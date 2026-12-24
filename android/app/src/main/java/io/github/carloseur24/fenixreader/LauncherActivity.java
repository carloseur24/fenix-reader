package io.github.carloseur24.fenixreader;

import android.content.pm.ActivityInfo;
import android.os.Bundle;

/**
 * TWA entry point. The reader supports portrait and landscape everywhere, so
 * the requested orientation stays unspecified (the manifest's "any").
 */
public class LauncherActivity extends com.google.androidbrowserhelper.trusted.LauncherActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
    }
}
