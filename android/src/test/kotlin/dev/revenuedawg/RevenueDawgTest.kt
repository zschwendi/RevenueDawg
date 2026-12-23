package dev.revenuedawg

import com.android.billingclient.api.Purchase
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class RevenueDawgTest {
    private val app = "com.example.revenuedawg"
    private val alice = "2bd806c97f0e00af1a1fc3328fa763a9269723c8db8fac4f93af71db186d6e90"
    private val plan = Plan("pro", "monthly", "example.pro.monthly")
    private val calls = mutableListOf<String>()
    private val tokens = mutableListOf<String>()
    private var idToken = "session-one"
    private val identity = JSONObject().put("customer", alice).put("environment", "Sandbox")
    private val receipt = JSONObject().put("id", "pro").put("product", plan.catalogId)
        .put("until", 3000L).put("state", "active")
    private val service = Transport { route, token, body ->
        calls.add(route)
        tokens.add(token)
        val result = JSONObject(identity.toString())
        when (route) {
            "play/customer" -> result.put("packageName", app).put("obfuscatedAccountId", "a".repeat(64))
                .put("plans", JSONArray().put(JSONObject().put("productId", "pro")
                    .put("basePlanId", "monthly").put("catalogId", plan.catalogId)))
            "play/verify", "entitlements" -> {
                if (route == "play/verify") {
                    assertEquals(1, body.length())
                    assertEquals("purchase-proof", body.getString("purchaseToken"))
                }
                result.put("asOf", 2000L).put("entitlements", JSONArray().put(receipt))
            }
            else -> error("Unexpected route")
        }
    }
    private val client = RevenueDawg(service, "alice", app) { idToken }

    @Test fun currentTokenAndServerTime() {
        assertEquals(listOf(plan), client.register())
        idToken = "session-two"
        val access = client.verifyPurchase(app, Purchase.PurchaseState.PURCHASED, "purchase-proof")
        assertTrue(access.has("pro", 2999))
        assertFalse(access.has("pro", 3000))
        assertFalse(access.has("unknown", 2200))
        assertEquals(listOf("session-one", "session-two"), tokens)
        receipt.put("until", 1900L)
        assertFalse(client.access().has("pro", 1500))
    }

    @Test fun lifetimePurchaseFromAppleNeedsNoPlayPurchase() {
        client.register()
        receipt.put("until", JSONObject.NULL).put("product", "example.pro.forever")
        assertTrue(client.access().has("pro"))
        assertEquals(listOf("play/customer", "entitlements"), calls)
    }

    @Test fun noSubmissionForPendingOrWrongApp() {
        assertThrows(IllegalStateException::class.java) { client.access() }
        client.register()
        assertThrows(IllegalArgumentException::class.java) {
            client.verifyPurchase(app, Purchase.PurchaseState.PENDING, "pending")
        }
        assertThrows(IllegalArgumentException::class.java) {
            client.verifyPurchase("different.app", Purchase.PurchaseState.PURCHASED, "other")
        }
        assertEquals(listOf("play/customer"), calls)
    }

    @Test fun rejectChangedAccountAndEnvironment() {
        client.register()
        identity.put("customer", "different")
        assertThrows(IllegalStateException::class.java) { client.access() }
        identity.put("customer", alice).put("environment", "Production")
        assertThrows(IllegalStateException::class.java) { client.register() }
        assertThrows(IllegalStateException::class.java) { client.access() }
    }

    @Test fun restrictEndpoint() {
        for (endpoint in listOf("http://example.invalid", "https://user@example.invalid",
            "https://example.invalid?apiKey=invalid", "https://example.invalid#fragment")) {
            assertThrows(IllegalArgumentException::class.java) {
                RevenueDawg(endpoint, "alice", app) { error("No network") }
            }
        }
    }
}
