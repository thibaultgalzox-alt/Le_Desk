// Regroupe les modules natifs (achats, sauvegarde, bouton retour) en un seul fichier, assemblé par construire.mjs.
import { Capacitor } from '@capacitor/core';
import { App } from '@capacitor/app';
import { Preferences } from '@capacitor/preferences';
import { Purchases } from '@revenuecat/purchases-capacitor';
window.NATIF_API = { plateforme: Capacitor.getPlatform(), natif: Capacitor.isNativePlatform(), App, Preferences, Purchases };
if (Capacitor.isNativePlatform()) App.addListener('backButton', ({ canGoBack }) => { if ((window.COMPTE && COMPTE.fermer()) || (window.OFFRE && OFFRE.fermer())) return; canGoBack ? history.back() : App.exitApp(); });
