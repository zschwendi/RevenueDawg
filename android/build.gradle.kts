plugins {
    id("com.android.library") version "9.5.3"
}

android {
    namespace = "dev.revenuedawg"
    compileSdk { version = release(37) }
    defaultConfig { minSdk = 26 }
}

dependencies {
    api("com.android.billingclient:billing:9.2.1")
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20261213")
}
