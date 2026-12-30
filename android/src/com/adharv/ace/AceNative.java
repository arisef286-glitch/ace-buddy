package com.adharv.ace;

import android.webkit.JavascriptInterface;

/**
 * The bridge exposed to the web app as window.AceNative.
 * WebView calls these methods on a private background thread, so anything that
 * touches UI (permissions, settings screens, TTS, vibration) hops to the UI thread.
 */
public final class AceNative {

    private final MainActivity activity;

    AceNative(MainActivity activity) {
        this.activity = activity;
    }

    /* ───────────── Voice & haptics ───────────── */

    @JavascriptInterface
    public void speak(String text) {
        activity.speakOnUi(text);
    }

    @JavascriptInterface
    public void stopSpeaking() {
        activity.stopSpeakingOnUi();
    }

    @JavascriptInterface
    public void vibrate(int ms) {
        activity.vibrateOnUi(ms);
    }

    /* ───────────── Notifications ───────────── */

    @JavascriptInterface
    public String getNotificationPermission() {
        return activity.isNotificationGranted() ? "granted" : "denied";
    }

    @JavascriptInterface
    public String requestNotificationPermission() {
        if (activity.isNotificationGranted()) return "granted";
        activity.requestNotificationsFromBridge();
        return "requested";
    }

    @JavascriptInterface
    public void openNotificationSettings() {
        activity.runOnUiThread(activity::openNotificationSettingsOnUi);
    }

    @JavascriptInterface
    public boolean canScheduleExact() {
        return activity.canScheduleExact();
    }

    @JavascriptInterface
    public void openExactAlarmSettings() {
        activity.runOnUiThread(activity::openExactAlarmSettingsOnUi);
    }

    /* ───────────── Camera ───────────── */

    @JavascriptInterface
    public String getCameraPermission() {
        return activity.isCameraGranted() ? "granted" : "denied";
    }

    @JavascriptInterface
    public String requestCameraPermission() {
        if (activity.isCameraGranted()) return "granted";
        activity.requestCameraFromBridge();
        return "requested";
    }

    @JavascriptInterface
    public void openAppSettings() {
        activity.runOnUiThread(activity::openAppSettingsOnUi);
    }

    /* ───────────── Reminder alarms ───────────── */

    /** Stores a work reminder and arms its alarm. triggerAt is a JavaScript epoch-millis number. */
    @JavascriptInterface
    public void scheduleWork(String id, String title, long triggerAt, boolean daily) {
        ReminderScheduler.scheduleWork(activity.getApplicationContext(), id, title, triggerAt, daily);
    }

    @JavascriptInterface
    public void cancelWork(String id) {
        ReminderScheduler.cancelWork(activity.getApplicationContext(), id);
    }

    /** Starts/restarts the water schedule from now. */
    @JavascriptInterface
    public void scheduleWater(int intervalMinutes, int startHour, int endHour) {
        ReminderScheduler.scheduleWater(activity.getApplicationContext(), intervalMinutes, startHour, endHour);
    }

    @JavascriptInterface
    public void cancelWater() {
        ReminderScheduler.cancelWater(activity.getApplicationContext());
    }

    @JavascriptInterface
    public long getWaterNextAt() {
        return ReminderScheduler.getWaterNextAt(activity.getApplicationContext());
    }

    /** Glasses confirmed from the notification's "Drank" action since the last call. */
    @JavascriptInterface
    public int consumePendingDrank() {
        return ReminderScheduler.consumePendingDrank(activity.getApplicationContext());
    }

    @JavascriptInterface
    public void rescheduleAll() {
        ReminderScheduler.rescheduleAll(activity.getApplicationContext());
    }

    /* ───────────── Optional cloud AI (user-supplied API key) ───────────── */

    /**
     * Performs an HTTP(S) request on a background thread for the optional cloud brain.
     * The result arrives in the page as window.__aceHttpResult(reqId, ok, status, body, error).
     * Never used by the built-in offline local brain.
     */
    @JavascriptInterface
    public void httpRequest(String reqId, String url, String method, String headersJson, String body) {
        activity.httpRequestFromBridge(reqId, url, method, headersJson, body);
    }

    /* ───────────── Shell info ───────────── */

    @JavascriptInterface
    public String getVersion() {
        return "1.1";
    }

    @JavascriptInterface
    public String getLaunchTab() {
        return activity.getLaunchTab();
    }
}
