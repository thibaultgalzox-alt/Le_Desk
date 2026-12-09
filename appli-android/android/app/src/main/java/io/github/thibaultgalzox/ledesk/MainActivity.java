package io.github.thibaultgalzox.ledesk;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.media.AudioAttributes;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        creerCanalPrix();
        // Bouton retour du téléphone : revenir à l'écran ou au volet précédent ; quitter seulement au fond (Accueil).
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                WebView w = getBridge() != null ? getBridge().getWebView() : null;
                if (w != null && w.canGoBack()) w.goBack();
                else finish();
            }
        });
    }

    // Canal « Alertes de prix » : importance maximale (bandeau et son), sonnerie TRADY (res/raw/alerte.wav), vibration.
    // Le serveur envoie les alertes de prix sur ce canal ; le son se règle ensuite dans les réglages Android du canal.
    private void creerCanalPrix() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm == null || nm.getNotificationChannel("prix") != null) return;
        NotificationChannel c = new NotificationChannel("prix", "Alertes de prix", NotificationManager.IMPORTANCE_HIGH);
        c.setDescription("Sonne au moment où un cours franchit ton seuil");
        Uri son = Uri.parse("android.resource://" + getPackageName() + "/raw/alerte");
        c.setSound(son, new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION_EVENT)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build());
        c.enableVibration(true);
        c.setVibrationPattern(new long[]{0, 250, 120, 250});
        c.enableLights(true);
        c.setLockscreenVisibility(android.app.Notification.VISIBILITY_PUBLIC);
        nm.createNotificationChannel(c);
    }
}
