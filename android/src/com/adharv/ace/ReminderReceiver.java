package com.adharv.ace;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;

import org.json.JSONObject;

/**
 * Fires the actual notifications when an Ace alarm goes off and handles
 * notification actions ("Drank", "Done").
 */
public class ReminderReceiver extends BroadcastReceiver {

    private static final String[] WATER_LINES = {
            "Time for a sip of water. Hydration hero, that's you!",
            "Ace says: hydrate, hero! Grab a glass.",
            "A little water break keeps the brain sharp.",
            "Sip sip hooray! Your body will thank you.",
            "Water check! One glass now, please.",
    };

    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) return;
        Context app = context.getApplicationContext();
        ReminderScheduler.ensureChannel(app);

        String action = intent.getAction();
        if (ReminderScheduler.ACTION_DRANK.equals(action)) {
            handleDrank(app);
        } else if (ReminderScheduler.ACTION_WORK_DONE.equals(action)) {
            handleWorkDone(app, intent.getStringExtra("id"));
        } else if (ReminderScheduler.ACTION_ALARM.equals(action)) {
            String kind = intent.getStringExtra("kind");
            if ("water".equals(kind)) {
                handleWaterAlarm(app);
            } else if ("work".equals(kind)) {
                handleWorkAlarm(app, intent.getStringExtra("id"));
            }
        }
    }

    /* ───────────────────────── Water ───────────────────────── */

    private void handleWaterAlarm(Context app) {
        SharedPreferences sp = ReminderScheduler.prefs(app);
        if (!sp.getBoolean(ReminderScheduler.K_WATER_ENABLED, false)) return;

        long now = System.currentTimeMillis();
        int interval = sp.getInt(ReminderScheduler.K_WATER_INTERVAL, 60);
        int start = sp.getInt(ReminderScheduler.K_WATER_START, 8);
        int end = sp.getInt(ReminderScheduler.K_WATER_END, 22);

        String line = WATER_LINES[(int) ((now / 60000L) % WATER_LINES.length)];
        postWaterNotification(app, line);

        // Restart the interval from now, honouring the active hours.
        ReminderScheduler.scheduleWater(app, interval, start, end);
    }

    private void handleDrank(Context app) {
        NotificationManager nm = (NotificationManager) app.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) nm.cancel(ReminderScheduler.WATER_NOTIFICATION_ID);

        SharedPreferences sp = ReminderScheduler.prefs(app);
        if (!sp.getBoolean(ReminderScheduler.K_WATER_ENABLED, false)) return;
        // Remember the glass so the in-app counter stays in step with the notification action.
        sp.edit().putInt(ReminderScheduler.K_WATER_PENDING_DRANK,
                sp.getInt(ReminderScheduler.K_WATER_PENDING_DRANK, 0) + 1).apply();
        ReminderScheduler.scheduleWater(app,
                sp.getInt(ReminderScheduler.K_WATER_INTERVAL, 60),
                sp.getInt(ReminderScheduler.K_WATER_START, 8),
                sp.getInt(ReminderScheduler.K_WATER_END, 22));
    }

    private void postWaterNotification(Context app, String line) {
        NotificationManager nm = (NotificationManager) app.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null || !canNotify(app)) return;

        Intent open = new Intent(app, MainActivity.class);
        open.setAction(ReminderScheduler.ACTION_OPEN_REMINDERS);
        open.setData(Uri.parse("ace://open/reminders/water"));
        open.putExtra(MainActivity.EXTRA_LAUNCH_TAB, "remind");
        open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent content = PendingIntent.getActivity(app, ReminderScheduler.WATER_CONTENT_REQUEST, open, piFlags());

        Intent drank = new Intent(app, ReminderReceiver.class);
        drank.setAction(ReminderScheduler.ACTION_DRANK);
        drank.setData(Uri.parse("ace://water/drank"));
        PendingIntent drankPi = PendingIntent.getBroadcast(app, ReminderScheduler.WATER_DRANK_REQUEST, drank, piFlags());

        Notification notification = new Notification.Builder(app, ReminderScheduler.CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_stat_ace)
                .setColor(0xFFFFB454)
                .setContentTitle("Water break")
                .setContentText(line)
                .setStyle(new Notification.BigTextStyle().bigText(line + " Tap \u201cDrank\u201d so Ace can reset the timer."))
                .setAutoCancel(true)
                .setCategory(Notification.CATEGORY_REMINDER)
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .setContentIntent(content)
                .addAction(new Notification.Action.Builder(R.drawable.ic_stat_ace, "Drank", drankPi).build())
                .build();
        nm.notify(ReminderScheduler.WATER_NOTIFICATION_ID, notification);
    }

    /* ───────────────────────── Work reminders ───────────────────────── */

    private void handleWorkAlarm(Context app, String id) {
        if (id == null || id.isEmpty()) return;
        JSONObject task = ReminderScheduler.findTask(app, id);
        if (task == null) return;

        String title = task.optString("title", "Reminder");
        boolean daily = task.optBoolean("daily", false);
        long at = task.optLong("at", 0L);
        long now = System.currentTimeMillis();

        if (daily) {
            // Keep the original wall-clock time even if the alarm was delivered late.
            long next = ReminderScheduler.nextDailyOccurrence(at > 0L ? at : now, now);
            ReminderScheduler.scheduleWork(app, id, title, next, true);
        } else {
            // One-off reminder has fired; forget the schedule (but keep the notification).
            ReminderScheduler.cancelWork(app, id);
        }
        postWorkNotification(app, id, title, daily);
    }

    private void postWorkNotification(Context app, String id, String title, boolean daily) {
        NotificationManager nm = (NotificationManager) app.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null || !canNotify(app)) return;

        Intent open = new Intent(app, MainActivity.class);
        open.setAction(ReminderScheduler.ACTION_OPEN_REMINDERS);
        open.setData(Uri.parse("ace://open/task/" + Uri.encode(id)));
        open.putExtra(MainActivity.EXTRA_LAUNCH_TAB, "remind");
        open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent content = PendingIntent.getActivity(app, ReminderScheduler.notificationIdFor(id), open, piFlags());

        Intent done = new Intent(app, ReminderReceiver.class);
        done.setAction(ReminderScheduler.ACTION_WORK_DONE);
        done.setData(Uri.parse("ace://task/done/" + Uri.encode(id)));
        done.putExtra("id", id);
        PendingIntent donePi = PendingIntent.getBroadcast(app, ReminderScheduler.notificationIdFor(id) + 7, done, piFlags());

        String text = daily
                ? "Ace's daily reminder. Tap it when you're done."
                : "It's time! Ace is reminding you right now.";

        Notification notification = new Notification.Builder(app, ReminderScheduler.CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_stat_ace)
                .setColor(0xFFFFB454)
                .setContentTitle(title)
                .setContentText(text)
                .setStyle(new Notification.BigTextStyle().bigText(text))
                .setAutoCancel(true)
                .setCategory(Notification.CATEGORY_REMINDER)
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .setContentIntent(content)
                .addAction(new Notification.Action.Builder(R.drawable.ic_stat_ace, daily ? "Got it" : "Done", donePi).build())
                .build();
        nm.notify(ReminderScheduler.notificationIdFor(id), notification);
    }

    private void handleWorkDone(Context app, String id) {
        if (id == null || id.isEmpty()) return;
        NotificationManager nm = (NotificationManager) app.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) nm.cancel(ReminderScheduler.notificationIdFor(id));

        JSONObject task = ReminderScheduler.findTask(app, id);
        // One-off reminders are finished; daily ones keep their schedule.
        if (task != null && !task.optBoolean("daily", false)) {
            ReminderScheduler.cancelWork(app, id);
        }
    }

    /* ───────────────────────── Helpers ───────────────────────── */

    private static boolean canNotify(Context app) {
        if (android.os.Build.VERSION.SDK_INT >= 33) {
            return app.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;
        }
        NotificationManager nm = (NotificationManager) app.getSystemService(Context.NOTIFICATION_SERVICE);
        return nm != null && nm.areNotificationsEnabled();
    }

    private static int piFlags() {
        return PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
    }
}
