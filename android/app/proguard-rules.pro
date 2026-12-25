# Keep JS bridge class and methods invoked by ui.mjs
-keep class com.elios.recovery.MainActivity$AndroidBridge {
    @android.webkit.JavascriptInterface <methods>;
}
