package com.scenario.english;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(SceneSpeakNativePlugin.class);
        super.onCreate(savedInstanceState);
    }
}
