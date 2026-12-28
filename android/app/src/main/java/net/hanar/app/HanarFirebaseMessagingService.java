package net.hanar.app;

import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.media.RingtoneManager;
import android.net.Uri;
import android.util.Log;

import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

import org.json.JSONObject;

import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Map;

/**
 * Handles FCM token rotation (onNewToken) and foreground notification display (onMessageReceived).
 * Background/killed notifications with a `notification` payload are displayed automatically by FCM
 * using the manifest default channel, icon, and accent color.
 */
public class HanarFirebaseMessagingService extends FirebaseMessagingService {
    private static final String TAG = "HanarFCM";
    private static final String PREFS_NAME = "hanar_native_auth";
    private static final String KEY_ACCESS_TOKEN = "hanar_access_token";
    private static final String KEY_PENDING_FCM_TOKEN = "hanar_pending_fcm_register_token";
    private static final String HANAR_API_ORIGIN = "https://www.hanar.net";

    @Override
    public void onNewToken(@NonNull String token) {
        super.onNewToken(token);
        if (token.isEmpty()) return;

        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        prefs.edit().putString(KEY_PENDING_FCM_TOKEN, token).apply();

        String bearer = prefs.getString(KEY_ACCESS_TOKEN, null);
        if (bearer == null || bearer.isEmpty()) {
            return;
        }

        HttpURLConnection conn = null;
        try {
            URL url = new URL(HANAR_API_ORIGIN + "/api/push/register-token");
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("POST");
            conn.setDoOutput(true);
            conn.setConnectTimeout(10000);
            conn.setReadTimeout(10000);
            conn.setRequestProperty("Authorization", "Bearer " + bearer);
            conn.setRequestProperty("Content-Type", "application/json; charset=utf-8");

            JSONObject payload = new JSONObject();
            payload.put("token", token);
            payload.put("platform", "android");
            byte[] body = payload.toString().getBytes(StandardCharsets.UTF_8);
            try (OutputStream os = conn.getOutputStream()) {
                os.write(body);
            }

            int code = conn.getResponseCode();
            if (code == 200) {
                prefs.edit().remove(KEY_PENDING_FCM_TOKEN).apply();
            } else {
                Log.w(TAG, "onNewToken register-token HTTP " + code);
            }
        } catch (Exception e) {
            Log.w(TAG, "onNewToken register-token error", e);
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    @Override
    public void onMessageReceived(@NonNull RemoteMessage remoteMessage) {
        super.onMessageReceived(remoteMessage);

        MainActivity.ensureHanarHighImportanceChannel(this);

        Map<String, String> data = remoteMessage.getData();
        RemoteMessage.Notification notification = remoteMessage.getNotification();

        String title = notification != null ? notification.getTitle() : data.get("title");
        String body = notification != null ? notification.getBody() : data.get("body");
        if (title == null || title.trim().isEmpty()) {
            if (body == null || body.trim().isEmpty()) {
                return;
            }
            title = "Hanar";
        }
        if (body == null) {
            body = "";
        }

        Intent intent = new Intent(this, MainActivity.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        for (Map.Entry<String, String> entry : data.entrySet()) {
            if (entry.getKey() != null && entry.getValue() != null) {
                intent.putExtra(entry.getKey(), entry.getValue());
            }
        }

        int notificationId = (int) (System.currentTimeMillis() & 0x7fffffff);
        PendingIntent pendingIntent = PendingIntent.getActivity(
            this,
            notificationId,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Uri soundUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
        int accentColor = ContextCompat.getColor(this, R.color.notification_accent);

        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, MainActivity.CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_notification_hanar)
            .setColor(accentColor)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
            .setAutoCancel(true)
            .setSound(soundUri)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setContentIntent(pendingIntent);

        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) {
            nm.notify(notificationId, builder.build());
        }
    }
}
