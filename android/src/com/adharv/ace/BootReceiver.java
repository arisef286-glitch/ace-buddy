package com.adharv.ace;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * Re-arms Ace's alarms after a reboot, an app update, or a clock/timezone change.
 */
public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) return;
        // All of these actions mean our previously scheduled alarms may be stale or gone.
        ReminderScheduler.rescheduleAll(context.getApplicationContext());
    }
}
