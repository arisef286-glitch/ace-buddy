package com.adharv.ace;

import android.app.AlarmManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.media.AudioAttributes;
import android.net.Uri;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.Calendar;

/**
 * Persists Ace's reminders and keeps the matching AlarmManager entries in sync.
 * All state lives in SharedPreferences so alarms survive app restarts and reboots.
 */
final class ReminderScheduler {

    static final String PREFS = "ace_reminders";
    static final String CHANNEL_ID = "ace_reminders";

    static final String ACTION_ALARM = "com.adharv.ace.action.REMIND_ALARM";
    static final String ACTION_DRANK = "com.adharv.ace.action.WATER_DRANK";
    static final String ACTION_WORK_DONE = "com.adharv.ace.action.WORK_DONE";
    static final String ACTION_OPEN_REMINDERS = "com.adharv.ace.action.OPEN_REMINDERS";

    static final int WATER_REQUEST_CODE = 9001;
    static final int WATER_NOTIFICATION_ID = 9001;
    static final int WATER_DRANK_REQUEST = 9101;
    static final int WATER_CONTENT_REQUEST = 9102;

    static final String K_WATER_ENABLED = "water_enabled";
    static final String K_WATER_INTERVAL = "water_interval";
    static final String K_WATER_START = "water_start";
    static final String K_WATER_END = "water_end";
    static final String K_WATER_NEXT = "water_next_at";
    static final String K_WATER_PENDING_DRANK = "water_pending_drank";
    static final String K_TASKS = "work_tasks";

    private static final String K_TASK_ID = "id";
    private static final String K_TASK_TITLE = "title";
    private static final String K_TASK_AT = "at";
    private static final String K_TASK_DAILY = "daily";

    private ReminderScheduler() {
    }

    /* ───────────────────────── Preferences ───────────────────────── */

    static SharedPreferences prefs(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static void ensureChannel(Context context) {
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null || nm.getNotificationChannel(CHANNEL_ID) != null) return;

        NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                context.getString(R.string.channel_name),
                NotificationManager.IMPORTANCE_HIGH);
        channel.setDescription(context.getString(R.string.channel_desc));
        channel.enableVibration(true);
        channel.setVibrationPattern(new long[]{0, 180, 90, 180});
        channel.setLockscreenVisibility(android.app.Notification.VISIBILITY_PUBLIC);
        channel.setSound(android.provider.Settings.System.DEFAULT_NOTIFICATION_URI,
                new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build());
        nm.createNotificationChannel(channel);
    }

    /* ───────────────────────── Water ───────────────────────── */

    /**
     * Mirrors computeNextWaterAt() in web/js/core.js.
     * candidate = now + interval; before start → same day at start; at/after end → next day at start.
     */
    static long computeNextWaterAt(long fromMs, int intervalMin, int startHour, int endHour) {
        int interval = Math.max(1, intervalMin);
        int start = clamp(startHour, 0, 23);
        int end = clamp(endHour, start + 1, 24);

        long candidate = fromMs + interval * 60000L;
        Calendar cal = Calendar.getInstance();
        cal.setTimeInMillis(candidate);
        double hour = cal.get(Calendar.HOUR_OF_DAY)
                + cal.get(Calendar.MINUTE) / 60.0
                + cal.get(Calendar.SECOND) / 3600.0;

        if (hour < start) {
            cal.set(Calendar.HOUR_OF_DAY, start);
            cal.set(Calendar.MINUTE, 0);
            cal.set(Calendar.SECOND, 0);
            cal.set(Calendar.MILLISECOND, 0);
            candidate = cal.getTimeInMillis();
        } else if (hour >= end) {
            cal.add(Calendar.DAY_OF_YEAR, 1);
            cal.set(Calendar.HOUR_OF_DAY, start);
            cal.set(Calendar.MINUTE, 0);
            cal.set(Calendar.SECOND, 0);
            cal.set(Calendar.MILLISECOND, 0);
            candidate = cal.getTimeInMillis();
        }
        return candidate;
    }

    static void scheduleWater(Context context, int intervalMin, int startHour, int endHour) {
        Context app = context.getApplicationContext();
        int interval = clamp(intervalMin, 5, 720);
        int start = clamp(startHour, 0, 23);
        int end = clamp(endHour, start + 1, 24);

        long now = System.currentTimeMillis();
        long next = computeNextWaterAt(now, interval, start, end);
        prefs(app).edit()
                .putBoolean(K_WATER_ENABLED, true)
                .putInt(K_WATER_INTERVAL, interval)
                .putInt(K_WATER_START, start)
                .putInt(K_WATER_END, end)
                .putLong(K_WATER_NEXT, next)
                .apply();
        setAlarm(app, next, waterAlarmIntent(app));
    }

    static void cancelWater(Context context) {
        Context app = context.getApplicationContext();
        prefs(app).edit()
                .putBoolean(K_WATER_ENABLED, false)
                .putLong(K_WATER_NEXT, 0L)
                .apply();
        cancelAlarm(app, waterAlarmIntent(app));
        NotificationManager nm = (NotificationManager) app.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) nm.cancel(WATER_NOTIFICATION_ID);
    }

    static long getWaterNextAt(Context context) {
        SharedPreferences sp = prefs(context);
        if (!sp.getBoolean(K_WATER_ENABLED, false)) return 0L;
        return sp.getLong(K_WATER_NEXT, 0L);
    }

    /**
     * "Drank" taps on the notification happen while the web UI may be closed.
     * They are queued here and the web app adds them to its glass counter on the next sync.
     */
    static int consumePendingDrank(Context context) {
        SharedPreferences sp = prefs(context);
        int pending = sp.getInt(K_WATER_PENDING_DRANK, 0);
        if (pending > 0) sp.edit().putInt(K_WATER_PENDING_DRANK, 0).apply();
        return pending;
    }

    private static PendingIntent waterAlarmIntent(Context context) {
        Intent intent = new Intent(context, ReminderReceiver.class);
        intent.setAction(ACTION_ALARM);
        intent.setData(Uri.parse("ace://alarm/water"));
        intent.putExtra("kind", "water");
        return PendingIntent.getBroadcast(context, WATER_REQUEST_CODE, intent, piFlags());
    }

    /* ───────────────────────── Work reminders ───────────────────────── */

    static void scheduleWork(Context context, String id, String title, long triggerAt, boolean daily) {
        if (id == null || id.isEmpty()) return;
        Context app = context.getApplicationContext();
        long now = System.currentTimeMillis();
        long at = triggerAt;

        if (daily) {
            // Daily reminders must always point at a future occurrence of their own wall-clock time.
            if (at <= now + 1000L) at = nextDailyOccurrence(at > 0L ? at : now, now);
        } else if (at <= now + 1000L) {
            // One-off reminders in the past are simply cleared.
            cancelWork(app, id);
            return;
        }

        putTask(app, id, title == null ? "Reminder" : title, at, daily);
        setAlarm(app, at, workAlarmIntent(app, id));
    }

    static void cancelWork(Context context, String id) {
        if (id == null || id.isEmpty()) return;
        Context app = context.getApplicationContext();
        removeTask(app, id);
        cancelAlarm(app, workAlarmIntent(app, id));
        NotificationManager nm = (NotificationManager) app.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) nm.cancel(notificationIdFor(id));
    }

    static JSONObject findTask(Context context, String id) {
        if (id == null) return null;
        JSONArray tasks = readTasks(prefs(context));
        for (int i = 0; i < tasks.length(); i++) {
            JSONObject t = tasks.optJSONObject(i);
            if (t != null && id.equals(t.optString(K_TASK_ID))) return t;
        }
        return null;
    }

    private static void putTask(Context context, String id, String title, long at, boolean daily) {
        SharedPreferences sp = prefs(context);
        JSONArray tasks = readTasks(sp);
        JSONArray updated = new JSONArray();
        for (int i = 0; i < tasks.length(); i++) {
            JSONObject t = tasks.optJSONObject(i);
            if (t != null && !id.equals(t.optString(K_TASK_ID))) updated.put(t);
        }
        JSONObject task = new JSONObject();
        try {
            task.put(K_TASK_ID, id);
            task.put(K_TASK_TITLE, title);
            task.put(K_TASK_AT, at);
            task.put(K_TASK_DAILY, daily);
        } catch (JSONException ignored) {
            return;
        }
        updated.put(task);
        sp.edit().putString(K_TASKS, updated.toString()).apply();
    }

    private static void removeTask(Context context, String id) {
        SharedPreferences sp = prefs(context);
        JSONArray tasks = readTasks(sp);
        JSONArray updated = new JSONArray();
        for (int i = 0; i < tasks.length(); i++) {
            JSONObject t = tasks.optJSONObject(i);
            if (t != null && !id.equals(t.optString(K_TASK_ID))) updated.put(t);
        }
        sp.edit().putString(K_TASKS, updated.toString()).apply();
    }

    private static void updateTaskAt(Context context, String id, long at) {
        SharedPreferences sp = prefs(context);
        JSONArray tasks = readTasks(sp);
        for (int i = 0; i < tasks.length(); i++) {
            JSONObject t = tasks.optJSONObject(i);
            if (t != null && id.equals(t.optString(K_TASK_ID))) {
                try {
                    t.put(K_TASK_AT, at);
                } catch (JSONException ignored) {
                    return;
                }
            }
        }
        sp.edit().putString(K_TASKS, tasks.toString()).apply();
    }

    static JSONArray readTasks(SharedPreferences sp) {
        String raw = sp.getString(K_TASKS, "[]");
        try {
            return new JSONArray(raw == null ? "[]" : raw);
        } catch (JSONException e) {
            return new JSONArray();
        }
    }

    static void writeTasks(SharedPreferences sp, JSONArray tasks) {
        sp.edit().putString(K_TASKS, tasks.toString()).apply();
    }

    private static PendingIntent workAlarmIntent(Context context, String id) {
        Intent intent = new Intent(context, ReminderReceiver.class);
        intent.setAction(ACTION_ALARM);
        intent.setData(Uri.parse("ace://alarm/work/" + Uri.encode(id)));
        intent.putExtra("kind", "work");
        intent.putExtra("id", id);
        return PendingIntent.getBroadcast(context, positiveHash(id), intent, piFlags());
    }

    /** Next occurrence of a daily reminder's local wall-clock time, after {@code afterMs}. */
    static long nextDailyOccurrence(long atMs, long afterMs) {
        Calendar cal = Calendar.getInstance();
        cal.setTimeInMillis(atMs);
        int guard = 0;
        while (cal.getTimeInMillis() <= afterMs + 1000L && guard < 400) {
            cal.add(Calendar.DAY_OF_YEAR, 1);
            guard++;
        }
        return cal.getTimeInMillis();
    }

    /* ───────────────────────── Reschedule (boot / permission / time change) ───────────────────────── */

    static void rescheduleAll(Context context) {
        Context app = context.getApplicationContext();
        ensureChannel(app);
        SharedPreferences sp = prefs(app);
        long now = System.currentTimeMillis();

        // Water
        if (sp.getBoolean(K_WATER_ENABLED, false)) {
            int interval = sp.getInt(K_WATER_INTERVAL, 60);
            int start = sp.getInt(K_WATER_START, 8);
            int end = sp.getInt(K_WATER_END, 22);
            long next = sp.getLong(K_WATER_NEXT, 0L);
            if (next <= now + 1000L) {
                next = computeNextWaterAt(now, interval, start, end);
                sp.edit().putLong(K_WATER_NEXT, next).apply();
            }
            setAlarm(app, next, waterAlarmIntent(app));
        }

        // Work reminders
        JSONArray tasks = readTasks(sp);
        JSONArray kept = new JSONArray();
        for (int i = 0; i < tasks.length(); i++) {
            JSONObject t = tasks.optJSONObject(i);
            if (t == null) continue;
            String id = t.optString(K_TASK_ID);
            if (id.isEmpty()) continue;
            boolean daily = t.optBoolean(K_TASK_DAILY, false);
            long at = t.optLong(K_TASK_AT, 0L);
            if (daily) {
                long next = at > now + 1000L ? at : nextDailyOccurrence(at > 0L ? at : now, now);
                if (next != at) {
                    try {
                        t.put(K_TASK_AT, next);
                    } catch (JSONException ignored) {
                    }
                }
                kept.put(t);
                setAlarm(app, next, workAlarmIntent(app, id));
            } else if (at > now + 1000L) {
                kept.put(t);
                setAlarm(app, at, workAlarmIntent(app, id));
            } else {
                // Expired one-off reminder: drop it quietly.
                cancelAlarm(app, workAlarmIntent(app, id));
            }
        }
        writeTasks(sp, kept);
    }

    /* ───────────────────────── Alarm helpers ───────────────────────── */

    private static void setAlarm(Context context, long triggerAt, PendingIntent pi) {
        AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;

        boolean exact = true;
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.S) {
            exact = am.canScheduleExactAlarms();
        }
        if (exact) {
            try {
                am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pi);
                return;
            } catch (SecurityException ignored) {
                // Exact alarm permission was revoked between the check and the call.
            }
        }
        am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pi);
    }

    private static void cancelAlarm(Context context, PendingIntent pi) {
        AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (am != null) am.cancel(pi);
        pi.cancel();
    }

    private static int piFlags() {
        return PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
    }

    /* ───────────────────────── Small shared utilities ───────────────────────── */

    private static int clamp(int value, int lo, int hi) {
        return Math.max(lo, Math.min(hi, value));
    }

    private static int positiveHash(String id) {
        return id.hashCode() & 0x3FFFFFFF;
    }

    static int notificationIdFor(String id) {
        return 0x40000000 | positiveHash(id);
    }
}
