import groovy.json.JsonSlurper
import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("rust")
}

val tauriProperties = Properties().apply {
    val propFile = file("tauri.properties")
    if (propFile.exists()) {
        propFile.inputStream().use { load(it) }
    }
}

// Tauri 的版本号只能写三段。对外显示的四段版本号（如 0.0.3.1）写在 package.json 的 displayVersion。
val displayVersion: String? = file("../../../../package.json").takeIf { it.isFile }
    ?.let { (JsonSlurper().parse(it) as Map<*, *>)["displayVersion"] as? String }

val signingFile = file(System.getenv("AIOLIST_ANDROID_SIGNING")
    ?: "${System.getProperty("user.home")}/.config/aiolist/android-signing.properties")
val signing = Properties()
if (signingFile.isFile) {
    signingFile.inputStream().use { signing.load(it) }
}
val checkReleaseSigning = tasks.register("checkReleaseSigning") {
    doLast {
        if (!signingFile.isFile) {
            throw GradleException("缺少 release 签名配置 $signingFile，请运行 scripts/android-keystore.sh 或设置 AIOLIST_ANDROID_SIGNING")
        }
        for (key in listOf("storeFile", "storePassword", "keyAlias", "keyPassword")) {
            if (signing.getProperty(key).isNullOrBlank()) {
                throw GradleException("release 签名配置缺少 $key")
            }
        }
    }
}
tasks.configureEach {
    if (name.startsWith("pre") && name.endsWith("ReleaseBuild")) {
        dependsOn(checkReleaseSigning)
    }
}

// aio 脚本随 Rust 动态库内嵌，运行时释放到 engine/aio。engine.zip 只放 node_modules。
val assistantEngine = file("../../../../../../crates/dashboard-assistant/engine")
tasks.withType<BuildTask>().configureEach {
    inputs.files(listOf("compat.mjs", "guard.mjs", "aio.mjs", "attachment.mjs", "official.yml", "third.yml")
        .map { assistantEngine.resolve(it) })
}

android {
    packaging {
        // Node 以独立进程运行，要由系统解到可执行目录，也不能再剥符号
        jniLibs.useLegacyPackaging = true
        jniLibs.keepDebugSymbols.add("**/libnode_exec.so")
    }
    // 由 scripts/build-assistant-runtime.sh 生成，没有时打出的包不带助手引擎
    val assistantRuntime = layout.buildDirectory.dir("assistant-runtime")
    sourceSets.getByName("main") {
        assets.srcDir(assistantRuntime.map { it.dir("assets") })
        jniLibs.srcDir(assistantRuntime.map { it.dir("jniLibs") })
    }
    androidResources { noCompress += "zip" }
    signingConfigs {
        create("release") {
            storeFile = signing.getProperty("storeFile")?.let { signingFile.parentFile.resolve(it) }
            storePassword = signing.getProperty("storePassword")
            keyAlias = signing.getProperty("keyAlias")
            keyPassword = signing.getProperty("keyPassword")
        }
    }
    compileSdk = 36
    namespace = "com.aiodashboard.desktop"
    defaultConfig {
        manifestPlaceholders["usesCleartextTraffic"] = "false"
        applicationId = "com.aiodashboard.desktop"
        minSdk = 30
        targetSdk = 36
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        versionCode = tauriProperties.getProperty("tauri.android.versionCode", "1").toInt()
        versionName = displayVersion ?: tauriProperties.getProperty("tauri.android.versionName", "1.0")
    }
    buildTypes {
        getByName("debug") {
            manifestPlaceholders["usesCleartextTraffic"] = "true"
            isDebuggable = true
            isJniDebuggable = true
            isMinifyEnabled = false
            packaging {
                jniLibs.keepDebugSymbols.add("*/arm64-v8a/*.so")
                jniLibs.keepDebugSymbols.add("*/armeabi-v7a/*.so")
                jniLibs.keepDebugSymbols.add("*/x86/*.so")
                jniLibs.keepDebugSymbols.add("*/x86_64/*.so")
            }
        }
        getByName("release") {
            signingConfig = signingConfigs.getByName("release")
            isMinifyEnabled = true
            proguardFiles(
                *fileTree(".") { include("**/*.pro") }
                    .plus(getDefaultProguardFile("proguard-android-optimize.txt"))
                    .toList().toTypedArray()
            )
        }
    }
    kotlinOptions {
        jvmTarget = "1.8"
    }
    buildFeatures {
        buildConfig = true
    }
}

rust {
    rootDirRel = "../../../"
}

dependencies {
    implementation("androidx.webkit:webkit:1.14.0")
    implementation("androidx.appcompat:appcompat:1.7.1")
    implementation("androidx.activity:activity-ktx:1.10.1")
    implementation("com.google.android.material:material:1.12.0")
    implementation("androidx.lifecycle:lifecycle-process:2.10.0")
    testImplementation("junit:junit:4.13.2")
    androidTestImplementation("androidx.test.ext:junit:1.1.4")
    androidTestImplementation("androidx.test.espresso:espresso-core:3.5.0")
}

apply(from = "tauri.build.gradle.kts")
