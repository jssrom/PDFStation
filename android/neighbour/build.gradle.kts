plugins {
    id("com.android.application")
}

// Only for tests/android/app.mjs: "another app" on the phone that shares files with PDF Station and takes files from it.
android {
    namespace = "io.github.jssrom.neighbour"
    compileSdk = 36
    defaultConfig {
        applicationId = "io.github.jssrom.neighbour"
        minSdk = 29
        targetSdk = 36
        versionCode = 1
        versionName = "1"
    }
    sourceSets.getByName("main").assets.directories.addAll(listOf("../../tests/fixtures/redaction", "../../tests/fixtures/arabic"))
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    lint { checkReleaseBuilds = false }
}
