package com.adharv.ace;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlarmManager;
import android.app.NotificationManager;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;
import android.provider.Settings;
import android.speech.tts.TextToSpeech;
import android.util.Log;
import android.view.ViewGroup;
import android.webkit.ConsoleMessage;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.ConnectException;
import java.net.HttpURLConnection;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Iterator;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

import javax.net.ssl.SSLException;

/**
 * Ace's Android shell.
 *
 * The whole interface (animations, Gesture Cam, reminders UI, chat) is a local web app
 * stored in assets/web. It is served to the WebView from a virtual, intercepted origin
 * (https://ace.local) so getUserMedia and WASM work without any network access.
 * This activity adds the native pieces: camera/notification permissions, text-to-speech,
 * haptics, exact alarms, an HTTP bridge used ONLY when the user opts into a cloud AI
 * provider with their own API key, and the JS bridge ("AceNative").
 */
public class MainActivity extends Activity {

    static final String EXTRA_LAUNCH_TAB = "launch_tab";
    private static final String TAG = "Ace";
    private static final String START_URL = "https://ace.local/";
    private static final String ASSET_ROOT = "web/";
    private static final String HOST = "ace.local";
    private static final int REQ_CAMERA = 7001;
    private static final int REQ_NOTIFICATIONS = 7002;
    private static final int HTTP_CONNECT_TIMEOUT_MS = 15000;
    private static final int HTTP_READ_TIMEOUT_MS = 90000;
    private static final int HTTP_MAX_BODY_BYTES = 1572864; // 1.5 MB

    private WebView webView;
    private AceNative bridge;
    // Optional cloud-AI requests run here so the WebView never waits on the network.
    private final ExecutorService httpExecutor = Executors.newFixedThreadPool(3);

    private boolean awaitingNotificationDialog = false;
    private boolean awaitingNotificationSettings = false;

    private TextToSpeech tts;
    private boolean ttsReady = false;
    private String pendingSpeech = null;

    /* ───────────────────────── Lifecycle ───────────────────────── */

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        ReminderScheduler.ensureChannel(getApplicationContext());
        getWindow().setStatusBarColor(Color.parseColor("#07080B"));
        getWindow().setNavigationBarColor(Color.parseColor("#07080B"));

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.parseColor("#07080B"));

        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#07080B"));
        root.addView(webView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(root);

        // Lets you inspect Ace with chrome://inspect while a device is connected over adb.
        WebView.setWebContentsDebuggingEnabled(true);

        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setUserAgentString(s.getUserAgentString() + " AceApp/1.1");

        webView.setOverScrollMode(WebView.OVER_SCROLL_NEVER);
        webView.setVerticalScrollBarEnabled(false);
        webView.setHorizontalScrollBarEnabled(false);

        bridge = new AceNative(this);
        webView.addJavascriptInterface(bridge, "AceNative");

        webView.setWebViewClient(new AceWebViewClient());
        webView.setWebChromeClient(new AceChromeClient());

        initTts();
        webView.loadUrl(START_URL);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        String tab = intent.getStringExtra(EXTRA_LAUNCH_TAB);
        if (tab != null) {
            intent.removeExtra(EXTRA_LAUNCH_TAB);
            openTabFromNative(tab);
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (awaitingNotificationSettings && webView != null) {
            webView.postDelayed(() -> {
                if (!awaitingNotificationSettings) return;
                awaitingNotificationSettings = false;
                sendCallback("notifications", isNotificationGranted());
            }, 600L);
        }
    }

    @Override
    protected void onDestroy() {
        httpExecutor.shutdownNow();
        if (tts != null) {
            try {
                tts.stop();
                tts.shutdown();
            } catch (Exception ignored) {
            }
            tts = null;
        }
        if (webView != null) {
            webView.removeJavascriptInterface("AceNative");
            webView.stopLoading();
        }
        super.onDestroy();
    }

    @Override
    public void onBackPressed() {
        if (webView == null) {
            finish();
            return;
        }
        // Give the web app first chance to close a sheet or leave a secondary tab.
        webView.evaluateJavascript(
                "(function(){try{return !!(window.aceHandleBack && window.aceHandleBack());}catch(e){return false;}})()",
                value -> {
                    if (!"true".equals(value)) finish();
                });
    }

    /* ───────────────────────── WebView clients ───────────────────────── */

    private final class AceWebViewClient extends WebViewClient {

        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            if (uri == null || !"https".equalsIgnoreCase(uri.getScheme()) || !HOST.equalsIgnoreCase(uri.getHost())) {
                return notFound();
            }
            String path = uri.getEncodedPath();
            if (path == null || path.isEmpty() || "/".equals(path)) {
                path = "/index.html";
            }
            if (path.contains("..") || path.contains("\\")) return notFound();

            String assetPath = ASSET_ROOT + path.substring(1);
            try {
                InputStream stream = getAssets().open(assetPath);
                String mime = mimeFor(assetPath);
                boolean text = mime.startsWith("text/") || mime.equals("application/json");
                String encoding = text ? "utf-8" : null;

                HashMap<String, String> headers = new HashMap<>();
                headers.put("Content-Type", text ? mime + "; charset=utf-8" : mime);
                headers.put("Cache-Control", "no-cache");
                int size = 0;
                try {
                    size = stream.available();
                } catch (IOException ignored) {
                }
                if (size > 0) headers.put("Content-Length", String.valueOf(size));
                return new WebResourceResponse(mime, encoding, 200, "OK", headers, stream);
            } catch (IOException e) {
                return notFound();
            }
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            if (uri == null) return true;
            String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.US);
            if ("https".equals(scheme) && HOST.equalsIgnoreCase(uri.getHost())) return false;
            if ("about".equals(scheme) || "data".equals(scheme) || "blob".equals(scheme) || "javascript".equals(scheme)) {
                return false;
            }
            // Ace is fully offline: never navigate to external sites.
            return true;
        }
    }

    private final class AceChromeClient extends WebChromeClient {

        @Override
        public void onPermissionRequest(final PermissionRequest request) {
            runOnUiThread(() -> {
                try {
                    Uri origin = request.getOrigin();
                    boolean trusted = origin != null
                            && "https".equalsIgnoreCase(origin.getScheme())
                            && HOST.equalsIgnoreCase(origin.getHost());
                    boolean wantsVideo = false;
                    String[] resources = request.getResources();
                    if (resources != null) {
                        for (String r : resources) {
                            if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(r)) wantsVideo = true;
                        }
                    }
                    boolean cameraGranted = checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED;
                    if (trusted && wantsVideo && cameraGranted) {
                        request.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
                    } else {
                        request.deny();
                    }
                } catch (Exception e) {
                    Log.w(TAG, "Permission request failed", e);
                }
            });
        }

        @Override
        public boolean onConsoleMessage(ConsoleMessage message) {
            if (message != null) {
                Log.d("AceWeb", message.message() + " @" + message.sourceId() + ":" + message.lineNumber());
            }
            return true;
        }
    }

    private static WebResourceResponse notFound() {
        HashMap<String, String> headers = new HashMap<>();
        headers.put("Cache-Control", "no-store");
        return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", headers,
                new ByteArrayInputStream(new byte[0]));
    }

    private static String mimeFor(String path) {
        String lower = path.toLowerCase(Locale.US);
        if (lower.endsWith(".html") || lower.endsWith(".htm")) return "text/html";
        if (lower.endsWith(".js") || lower.endsWith(".mjs")) return "text/javascript";
        if (lower.endsWith(".css")) return "text/css";
        if (lower.endsWith(".json") || lower.endsWith(".map")) return "application/json";
        if (lower.endsWith(".wasm")) return "application/wasm";
        if (lower.endsWith(".task")) return "application/octet-stream";
        if (lower.endsWith(".woff2")) return "font/woff2";
        if (lower.endsWith(".woff")) return "font/woff";
        if (lower.endsWith(".ttf")) return "font/ttf";
        if (lower.endsWith(".webp")) return "image/webp";
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
        if (lower.endsWith(".svg")) return "image/svg+xml";
        if (lower.endsWith(".ico")) return "image/x-icon";
        return "application/octet-stream";
    }

    /* ───────────────────────── JS bridge helpers (called by AceNative) ───────────────────────── */

    String getLaunchTab() {
        Intent intent = getIntent();
        if (intent == null) return "";
        String tab = intent.getStringExtra(EXTRA_LAUNCH_TAB);
        if (tab == null) return "";
        intent.removeExtra(EXTRA_LAUNCH_TAB);
        return tab;
    }

    void openTabFromNative(String tab) {
        if (webView == null || tab == null) return;
        final String safe = tab.replaceAll("[^a-z]", "");
        if (!"home".equals(safe) && !"chat".equals(safe) && !"remind".equals(safe) && !"settings".equals(safe)) return;
        runOnUiThread(() -> webView.evaluateJavascript(
                "window.aceOpenTab && window.aceOpenTab('" + safe + "')", null));
    }

    void sendCallback(final String type, final boolean value) {
        if (webView == null) return;
        runOnUiThread(() -> {
            if (webView == null) return;
            webView.evaluateJavascript("window.__aceNativeCallback && window.__aceNativeCallback('"
                    + type + "', " + value + ")", null);
        });
    }

    /* ───────────────────────── Optional cloud AI: HTTP bridge ───────────────────────── */

    /**
     * Called from the AceNative bridge thread for the OPTIONAL cloud brain (OpenAI-compatible chat APIs).
     * The built-in local brain never calls this. The result is delivered to
     * window.__aceHttpResult(reqId, ok, status, body, error) on the UI thread.
     */
    void httpRequestFromBridge(final String reqId, final String urlString, final String method,
                               final String headersJson, final String body) {
        if (reqId == null || reqId.isEmpty()) return;
        try {
            httpExecutor.execute(() -> {
                boolean ok = false;
                int status = 0;
                String responseBody = "";
                String error = "";
                HttpURLConnection conn = null;
                try {
                    URL url = new URL(urlString == null ? "" : urlString.trim());
                    String scheme = url.getProtocol() == null ? "" : url.getProtocol().toLowerCase(Locale.US);
                    if (!"https".equals(scheme) && !"http".equals(scheme)) {
                        error = "Only http(s) URLs are allowed.";
                    } else {
                        String verb = method == null || method.trim().isEmpty() ? "GET" : method.trim().toUpperCase(Locale.US);
                        conn = (HttpURLConnection) url.openConnection();
                        conn.setRequestMethod(verb);
                        conn.setConnectTimeout(HTTP_CONNECT_TIMEOUT_MS);
                        conn.setReadTimeout(HTTP_READ_TIMEOUT_MS);
                        conn.setInstanceFollowRedirects(true);
                        conn.setUseCaches(false);
                        conn.setRequestProperty("Accept", "application/json");
                        conn.setRequestProperty("User-Agent", "AceApp/1.1");
                        boolean hasContentType = false;
                        if (headersJson != null && !headersJson.trim().isEmpty()) {
                            try {
                                JSONObject h = new JSONObject(headersJson);
                                Iterator<String> keys = h.keys();
                                while (keys.hasNext()) {
                                    String k = keys.next();
                                    String v = h.optString(k, "");
                                    if (k == null || k.isEmpty() || v == null) continue;
                                    String lk = k.toLowerCase(Locale.US);
                                    if (lk.equals("host") || lk.equals("content-length") || lk.equals("connection")) continue;
                                    if (lk.equals("content-type")) hasContentType = true;
                                    conn.setRequestProperty(k, v);
                                }
                            } catch (Exception ignored) {
                                // Ignore malformed extra headers; the essentials below still apply.
                            }
                        }
                        if (body != null && !body.isEmpty() && !"GET".equals(verb) && !"HEAD".equals(verb)) {
                            if (!hasContentType) conn.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                            byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
                            conn.setDoOutput(true);
                            conn.setFixedLengthStreamingMode(bytes.length);
                            try (OutputStream os = conn.getOutputStream()) {
                                os.write(bytes);
                                os.flush();
                            }
                        }
                        status = conn.getResponseCode();
                        InputStream stream = status >= 400 ? conn.getErrorStream() : conn.getInputStream();
                        if (stream == null && status >= 400) stream = conn.getErrorStream();
                        responseBody = readStreamLimited(stream, HTTP_MAX_BODY_BYTES);
                        ok = status >= 200 && status < 400;
                        if (!ok) error = "HTTP " + status;
                    }
                } catch (Exception e) {
                    error = friendlyHttpError(e);
                } finally {
                    if (conn != null) {
                        try {
                            conn.disconnect();
                        } catch (Exception ignored) {
                        }
                    }
                }
                final boolean fOk = ok;
                final int fStatus = status;
                final String fBody = responseBody == null ? "" : responseBody;
                final String fError = error == null ? "" : error;
                runOnUiThread(() -> {
                    if (webView == null) return;
                    webView.evaluateJavascript("window.__aceHttpResult && window.__aceHttpResult("
                            + JSONObject.quote(reqId) + "," + fOk + "," + fStatus + ","
                            + JSONObject.quote(fBody) + "," + JSONObject.quote(fError) + ")", null);
                });
            });
        } catch (Exception e) {
            // Executor already shut down (activity is going away) — nothing to deliver.
            Log.w(TAG, "HTTP request not queued", e);
        }
    }

    private static String readStreamLimited(InputStream in, int maxBytes) throws IOException {
        if (in == null) return "";
        try (InputStream s = in; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int total = 0;
            int n;
            while ((n = s.read(buf)) != -1) {
                if (total + n > maxBytes) {
                    int allow = maxBytes - total;
                    if (allow > 0) out.write(buf, 0, allow);
                    break;
                }
                out.write(buf, 0, n);
                total += n;
            }
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    private static String friendlyHttpError(Exception e) {
        if (e instanceof SocketTimeoutException) return "The request timed out.";
        if (e instanceof UnknownHostException) return "Couldn't find that server. Check the base URL and your internet connection.";
        if (e instanceof ConnectException) return "Couldn't connect to the server. Check the base URL and your internet connection.";
        if (e instanceof SSLException) return "The secure connection failed (SSL). Check the base URL.";
        String msg = e.getMessage();
        return msg == null || msg.trim().isEmpty() ? e.getClass().getSimpleName() : msg.trim();
    }

    /* ───────────────────────── Permissions ───────────────────────── */

    boolean isNotificationGranted() {
        if (Build.VERSION.SDK_INT >= 33) {
            return checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;
        }
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        return nm != null && nm.areNotificationsEnabled();
    }

    boolean isCameraGranted() {
        return checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED;
    }

    /** Called from the bridge thread. Results arrive through __aceNativeCallback('camera', ok). */
    void requestCameraFromBridge() {
        runOnUiThread(() -> {
            if (isFinishing() || isDestroyed()) return;
            if (isCameraGranted()) {
                sendCallback("camera", true);
                return;
            }
            requestPermissions(new String[]{Manifest.permission.CAMERA}, REQ_CAMERA);
        });
    }

    /** Called from the bridge thread. Results arrive through __aceNativeCallback('notifications', ok). */
    void requestNotificationsFromBridge() {
        runOnUiThread(() -> {
            if (isFinishing() || isDestroyed()) return;
            if (isNotificationGranted()) {
                sendCallback("notifications", true);
                return;
            }
            if (Build.VERSION.SDK_INT >= 33) {
                awaitingNotificationDialog = true;
                requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQ_NOTIFICATIONS);
            } else {
                awaitingNotificationSettings = true;
                if (!openNotificationSettingsOnUi()) {
                    awaitingNotificationSettings = false;
                    sendCallback("notifications", false);
                }
            }
        });
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        boolean granted = grantResults != null && grantResults.length > 0
                && grantResults[0] == PackageManager.PERMISSION_GRANTED;
        if (requestCode == REQ_CAMERA) {
            sendCallback("camera", granted && isCameraGranted());
        } else if (requestCode == REQ_NOTIFICATIONS) {
            awaitingNotificationDialog = false;
            sendCallback("notifications", isNotificationGranted());
        }
    }

    void openAppSettingsOnUi() {
        try {
            Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.fromParts("package", getPackageName(), null));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(intent);
        } catch (ActivityNotFoundException e) {
            Log.w(TAG, "App settings screen unavailable", e);
            sendCallback("notifications", isNotificationGranted());
        }
    }

    boolean openNotificationSettingsOnUi() {
        try {
            Intent intent;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                intent = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
                intent.putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName());
            } else {
                intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        Uri.fromParts("package", getPackageName(), null));
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(intent);
            return true;
        } catch (ActivityNotFoundException e) {
            try {
                Intent fallback = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        Uri.fromParts("package", getPackageName(), null));
                fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(fallback);
                return true;
            } catch (ActivityNotFoundException e2) {
                Log.w(TAG, "Notification settings screen unavailable", e2);
                return false;
            }
        }
    }

    boolean canScheduleExact() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            AlarmManager am = (AlarmManager) getSystemService(Context.ALARM_SERVICE);
            return am != null && am.canScheduleExactAlarms();
        }
        return true;
    }

    void openExactAlarmSettingsOnUi() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            try {
                Intent intent = new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,
                        Uri.parse("package:" + getPackageName()));
                startActivity(intent);
            } catch (ActivityNotFoundException e) {
                openAppSettingsOnUi();
            }
        } else {
            openAppSettingsOnUi();
        }
    }

    /* ───────────────────────── Text to speech ───────────────────────── */

    private void initTts() {
        tts = new TextToSpeech(this, status -> {
            if (status == TextToSpeech.SUCCESS && tts != null) {
                int result = tts.setLanguage(Locale.US);
                if (result == TextToSpeech.LANG_MISSING_DATA || result == TextToSpeech.LANG_NOT_SUPPORTED) {
                    tts.setLanguage(Locale.getDefault());
                }
                tts.setSpeechRate(1.03f);
                tts.setPitch(1.07f);
                ttsReady = true;
                String queued = pendingSpeech;
                pendingSpeech = null;
                if (queued != null) tts.speak(queued, TextToSpeech.QUEUE_FLUSH, null, "ace");
            }
        });
    }

    void speakOnUi(final String text) {
        if (text == null || text.trim().isEmpty()) return;
        runOnUiThread(() -> {
            if (!ttsReady || tts == null) {
                pendingSpeech = text;
                return;
            }
            try {
                tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, "ace");
            } catch (Exception e) {
                Log.w(TAG, "TTS speak failed", e);
            }
        });
    }

    void stopSpeakingOnUi() {
        pendingSpeech = null;
        runOnUiThread(() -> {
            if (tts != null) {
                try {
                    tts.stop();
                } catch (Exception ignored) {
                }
            }
        });
    }

    /* ───────────────────────── Haptics ───────────────────────── */

    void vibrateOnUi(final int ms) {
        runOnUiThread(() -> {
            int duration = Math.max(1, Math.min(1000, ms));
            try {
                Vibrator vibrator;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    VibratorManager manager = (VibratorManager) getSystemService(Context.VIBRATOR_MANAGER_SERVICE);
                    vibrator = manager != null ? manager.getDefaultVibrator() : null;
                } else {
                    vibrator = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
                }
                if (vibrator == null || !vibrator.hasVibrator()) return;
                vibrator.vibrate(VibrationEffect.createOneShot(duration, VibrationEffect.DEFAULT_AMPLITUDE));
            } catch (Exception e) {
                Log.w(TAG, "Vibrate failed", e);
            }
        });
    }
}
