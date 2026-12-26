package net.hanar.app;

import android.app.Application;

/**
 * Ensures the FCM default notification channel exists before any Activity launch.
 * When the app is swiped away, FCM can still post to MainActivity.CHANNEL_ID.
 */
public class HanarApplication extends Application {
    @Override
    public void onCreate() {
        super.onCreate();
        MainActivity.ensureHanarHighImportanceChannel(this);
    }
}
