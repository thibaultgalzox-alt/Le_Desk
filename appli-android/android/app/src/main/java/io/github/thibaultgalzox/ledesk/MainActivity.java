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

    // Canaux « Alertes de prix » : importance haute (bandeau et son), une sonnerie TRADY par canal (res/raw), vibration.
    // Android fixe le son d'un canal à sa création : le serveur choisit donc le canal selon la sonnerie de l'alerte
    // (prix = carillon, prix_cloche, prix_bip, prix_sonar, prix_alarme, prix_caisse).
    private void creerCanalPrix() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm == null) return;
        String[][] sons = {{"prix", "alerte", "Carillon"}, {"prix_cloche", "son_cloche", "Cloche"}, {"prix_bip", "son_bip", "Bip"},
            {"prix_sonar", "son_sonar", "Sonar"}, {"prix_alarme", "son_alarme", "Alarme"}, {"prix_caisse", "son_caisse", "Caisse"}};
        for (String[] x : sons) {
            if (nm.getNotificationChannel(x[0]) != null) continue;
            NotificationChannel c = new NotificationChannel(x[0], "Alertes de prix : " + x[2], NotificationManager.IMPORTANCE_HIGH);
            c.setDescription("Sonne au moment où un cours franchit ton seuil");
            Uri son = Uri.parse("android.resource://" + getPackageName() + "/raw/" + x[1]);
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
}
