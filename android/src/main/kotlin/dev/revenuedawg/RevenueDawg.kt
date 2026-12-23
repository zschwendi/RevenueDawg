package dev.revenuedawg

import android.app.Activity
import com.android.billingclient.api.*
import java.io.IOException
import java.net.URI
import java.security.MessageDigest
import javax.net.ssl.HttpsURLConnection
import org.json.JSONObject

data class Plan(val productId: String, val basePlanId: String, val catalogId: String)
data class Grant(val id: String, val product: String, val until: Long?, val state: String)
data class Access(val asOf: Long, val entitlements: List<Grant>) {
    fun has(id: String, now: Long = System.currentTimeMillis()) = entitlements.any {
        it.id == id && (it.until == null || it.until > maxOf(now, asOf))
    }
}

class RequestFailure(val status: Int, val code: String) : IOException("RevenueDawg HTTP $status ($code)")

internal fun interface Transport {
    fun post(route: String, token: String, body: JSONObject): JSONObject
}

private class Https(endpoint: String) : Transport {
    private val base = URI(endpoint.trimEnd('/')).also {
        require(it.scheme == "https" && !it.host.isNullOrBlank() && it.userInfo == null &&
            it.query == null && it.fragment == null) { "Use a trusted HTTPS function URL" }
    }

    override fun post(route: String, token: String, body: JSONObject): JSONObject {
        val request = URI("$base/v1/$route").toURL().openConnection() as HttpsURLConnection
        try {
            request.requestMethod = "POST"
            request.instanceFollowRedirects = false
            request.useCaches = false
            request.connectTimeout = 10_000
            request.readTimeout = 65_000
            request.setRequestProperty("Authorization", "Bearer $token")
            request.setRequestProperty("Content-Type", "application/json")
            request.doOutput = true
            request.outputStream.use { it.write(body.toString().toByteArray()) }
            val status = request.responseCode
            if (status != 200) {
                val code = runCatching {
                    val message = request.errorStream.bufferedReader().use { it.readText() }
                    JSONObject(message).getString("error").takeIf { it.matches(Regex("[a-z_]{1,60}")) }
                }.getOrNull() ?: "request_failed"
                throw RequestFailure(status, code)
            }
            return request.inputStream.bufferedReader().use { JSONObject(it.readText()) }
        } finally {
            request.disconnect()
        }
    }
}

/** One instance per signed-in Firebase user. Run register, verify and access off the UI thread. */
class RevenueDawg internal constructor(
    private val transport: Transport,
    uid: String,
    private val packageName: String,
    private val idToken: () -> String
) {
    constructor(endpoint: String, uid: String, packageName: String, idToken: () -> String) :
        this(Https(endpoint), uid, packageName, idToken)

    private val customer = MessageDigest.getInstance("SHA-256").digest(uid.toByteArray())
        .joinToString("") { "%02x".format(it) }
    private class Registration(val account: String, val plans: List<Plan>)
    @Volatile private var registration: Registration? = null

    init {
        require(uid.isNotBlank() && packageName.isNotBlank())
    }

    private fun post(path: String, body: JSONObject = JSONObject()): JSONObject {
        val token = idToken()
        require(token.isNotBlank() && token.none { it.isWhitespace() })
        val result = transport.post(path, token, body)
        check(result.getString("customer") == customer && result.getString("environment") == "Sandbox") {
            "Unexpected account or environment"
        }
        return result
    }

    fun register(): List<Plan> {
        registration = null
        val response = post("play/customer")
        check(response.getString("packageName") == packageName) { "Unexpected Play package" }
        val account = response.getString("obfuscatedAccountId")
        check(account.matches(Regex("[a-f0-9]{64}")))
        val rows = response.getJSONArray("plans")
        val plans = List(rows.length()) { index ->
            val row = rows.getJSONObject(index)
            Plan(row.getString("productId"), row.getString("basePlanId"), row.getString("catalogId"))
        }
        registration = Registration(account, plans.toList())
        return plans
    }

    private fun registered() = checkNotNull(registration) { "Register the active account first" }

    private fun accessFrom(response: JSONObject): Access {
        val rows = response.getJSONArray("entitlements")
        return Access(response.getLong("asOf"), List(rows.length()) { index ->
            val row = rows.getJSONObject(index)
            val state = row.getString("state")
            check(state == "active" || state == "grace")
            check(row.has("until"))
            Grant(row.getString("id"), row.getString("product"),
                if (row.isNull("until")) null else row.getLong("until"), state)
        })
    }

    /** Returns the shared Apple and Play snapshot, including when Play reports no purchases. */
    fun access(): Access {
        registered()
        return accessFrom(post("entitlements"))
    }

    /** Use fresh ProductDetails to display localized pricing for this base plan. */
    fun query(billing: BillingClient, plan: Plan, callback: ProductDetailsResponseListener) {
        require(plan in registered().plans)
        val product = QueryProductDetailsParams.Product.newBuilder()
            .setProductType(BillingClient.ProductType.SUBS).setProductId(plan.productId).build()
        billing.queryProductDetailsAsync(QueryProductDetailsParams.newBuilder()
            .setProductList(listOf(product)).build(), callback)
    }

    fun offer(plan: Plan, product: ProductDetails): ProductDetails.SubscriptionOfferDetails {
        require(plan in registered().plans && product.productId == plan.productId &&
            product.productType == BillingClient.ProductType.SUBS && product.packageName == packageName)
        return requireNotNull(product.subscriptionOfferDetails?.singleOrNull {
            it.basePlanId == plan.basePlanId && it.offerId == null && it.installmentPlanDetails == null
        }) { "Matching base plan unavailable" }
    }

    /** Call on the UI thread after showing the selected plan's actual price and terms. */
    fun launch(activity: Activity, billing: BillingClient, plan: Plan, product: ProductDetails): BillingResult {
        require(activity.packageName == packageName)
        val item = BillingFlowParams.ProductDetailsParams.newBuilder().setProductDetails(product)
            .setOfferToken(offer(plan, product).offerToken).build()
        return billing.launchBillingFlow(activity, BillingFlowParams.newBuilder()
            .setProductDetailsParamsList(listOf(item))
            .setObfuscatedAccountId(registered().account).build())
    }

    /** Query on foreground and user-initiated restore. Verify returned purchases before refreshing access. */
    fun restore(billing: BillingClient, callback: PurchasesResponseListener) {
        registered()
        billing.queryPurchasesAsync(QueryPurchasesParams.newBuilder()
            .setProductType(BillingClient.ProductType.SUBS).includeSuspendedSubscriptions(true).build(), callback)
    }

    /** Only the backend verifies, grants and acknowledges. Never finish a pending purchase locally. */
    fun verify(purchase: Purchase): Access = verifyPurchase(
        purchase.packageName, purchase.purchaseState, purchase.purchaseToken
    )

    internal fun verifyPurchase(app: String, state: Int, token: String): Access {
        registered()
        require(app == packageName && state == Purchase.PurchaseState.PURCHASED && token.isNotBlank())
        return accessFrom(post("play/verify", JSONObject().put("purchaseToken", token)))
    }
}
