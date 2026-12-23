import groovy.json.JsonSlurper

plugins {
    id("com.android.application")
}

// The version is the one in package.json: 5.9.0 becomes 50900.
val appVersion = (JsonSlurper().parse(rootProject.file("../package.json")) as Map<*, *>)["version"] as String
val versionNumbers = appVersion.split(".", "-").take(3).map { it.toInt() }

val keyFile: String? = System.getenv("ANDROID_KEYSTORE_FILE")

android {
    namespace = "io.github.jssrom.pdfstation"
    compileSdk = 36

    defaultConfig {
        applicationId = "io.github.jssrom.pdfstation"
        minSdk = 29 // Android 10: files can go into Downloads without any storage permission
        targetSdk = 36
        versionName = appVersion
        versionCode = versionNumbers[0] * 10000 + versionNumbers[1] * 100 + versionNumbers[2]
    }

    signingConfigs {
        if (keyFile != null) {
            create("release") {
                storeFile = file(keyFile)
                storePassword = System.getenv("ANDROID_KEYSTORE_PASSWORD")
                keyAlias = "pdfstation"
                keyPassword = System.getenv("ANDROID_KEYSTORE_PASSWORD")
            }
        }
    }

    buildTypes {
        debug {
            applicationIdSuffix = ".test"
            versionNameSuffix = "-test"
        }
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.findByName("release")
        }
    }

    // The built site: `npm run build:android` writes it.
    sourceSets.getByName("main").assets.directories.add("../../dist-android")

    // These are compressed already, or read in one go.
    androidResources { noCompress += listOf("woff2", "png", "gz_") }

    buildFeatures { buildConfig = true }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    // Google's list of libraries, encrypted into the file. The app has no libraries, and nobody else could read it.
    dependenciesInfo {
        includeInApk = false
        includeInBundle = false
    }

    lint {
        warningsAsErrors = false
        abortOnError = true
    }
}
