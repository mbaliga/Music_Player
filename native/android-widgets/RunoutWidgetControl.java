package com.runout.app;

import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Play, pause, next and previous pressed on a widget. Not exported: only the widget's own buttons reach it. */
public final class RunoutWidgetControl extends BroadcastReceiver {
    static PendingIntent press(Context c, String what) {
        return PendingIntent.getBroadcast(c, what.hashCode(), new Intent(c, RunoutWidgetControl.class).setAction(what), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    @Override public void onReceive(Context c, Intent i) {
        // The player went away after the widget was drawn: draw it again, and its Play now opens Runout.
        if (!MediaPlaybackService.control(i.getAction())) RunoutWidgets.playingChanged(c);
    }
}
