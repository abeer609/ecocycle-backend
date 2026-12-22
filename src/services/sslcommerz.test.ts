import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildSslCommerzInitParams,
  getSslCommerzEndpoints,
  initiateSslCommerzSession,
  isVerifiedSslCommerzPayment,
  validateSslCommerzPayment,
  type SslCommerzConfig,
  type SslCommerzInitInput,
} from "./sslcommerz.js";

const sandboxConfig: SslCommerzConfig = {
  storeId: "test_store_id",
  storePassword: "test_store_password",
  sandbox: true,
};

const initInput: SslCommerzInitInput = {
  totalAmount: 84,
  currency: "BDT",
  transactionId: "EC-TEST-123",
  successUrl: "http://localhost:5050/api/payments/sslcommerz/success",
  failUrl: "http://localhost:5050/api/payments/sslcommerz/fail",
  cancelUrl: "http://localhost:5050/api/payments/sslcommerz/cancel",
  ipnUrl: "http://localhost:5050/api/payments/sslcommerz/ipn",
  customerName: "Test Customer",
  customerEmail: "customer@example.com",
  customerPhone: "01700000000",
  customerAddress: "House 12, Road 5",
  customerCity: "Dhaka",
  customerPostcode: "1000",
  customerCountry: "Bangladesh",
  productName: "Waste collection WR-TEST",
  productCategory: "Waste collection",
  productProfile: "general",
  valueA: "payment-id",
  valueB: "WR-TEST",
};

describe("SSLCommerz endpoints and init payload", () => {
  it("selects sandbox and live endpoints", () => {
    assert.deepEqual(getSslCommerzEndpoints(sandboxConfig), {
      initUrl: "https://sandbox.sslcommerz.com/gwprocess/v4/api.php",
      validationUrl: "https://sandbox.sslcommerz.com/validator/api/validationserverAPI.php",
    });
    assert.equal(
      getSslCommerzEndpoints({ ...sandboxConfig, sandbox: false }).initUrl,
      "https://securepay.sslcommerz.com/gwprocess/v4/api.php",
    );
  });

  it("builds the required gateway fields and formatted amount", () => {
    const params = buildSslCommerzInitParams(sandboxConfig, initInput);
    assert.equal(params.get("store_id"), "test_store_id");
    assert.equal(params.get("total_amount"), "84.00");
    assert.equal(params.get("currency"), "BDT");
    assert.equal(params.get("tran_id"), "EC-TEST-123");
    assert.equal(params.get("success_url"), initInput.successUrl);
    assert.equal(params.get("shipping_method"), "NO");
    assert.equal(params.get("product_profile"), "general");
    assert.equal(params.get("value_a"), "payment-id");
  });
  it("truncates customer and product fields to SSLCommerz documented limits", () => {
    const params = buildSslCommerzInitParams(sandboxConfig, {
      ...initInput,
      customerName: "N".repeat(70),
      customerEmail: `${"e".repeat(60)}@example.com`,
      customerAddress: "A".repeat(130),
      customerCity: "C".repeat(70),
      customerPostcode: "P".repeat(40),
      customerCountry: "B".repeat(70),
      customerPhone: "1".repeat(30),
      productName: "X".repeat(300),
      productCategory: "Y".repeat(120),
      transactionId: "T".repeat(40),
    });

    assert.equal(params.get("cus_name"), "N".repeat(50));
    assert.equal(params.get("cus_email"), "e".repeat(50));
    assert.equal(params.get("cus_add1"), "A".repeat(50));
    assert.equal(params.get("cus_city"), "C".repeat(50));
    assert.equal(params.get("cus_postcode"), "P".repeat(30));
    assert.equal(params.get("cus_country"), "B".repeat(50));
    assert.equal(params.get("cus_phone"), "1".repeat(20));
    assert.equal(params.get("product_name"), "X".repeat(255));
    assert.equal(params.get("product_category"), "Y".repeat(100));
    assert.equal(params.get("tran_id"), "T".repeat(30));
  });
});

describe("initiateSslCommerzSession", () => {
  it("posts the payload and returns the gateway page URL and session key", async () => {
    let seenUrl = "";
    let seenInit: RequestInit | undefined;
    const mockFetch = (async (url: string | URL | Request, init?: RequestInit) => {
      seenUrl = String(url);
      seenInit = init;
      return new Response(
        JSON.stringify({
          status: "SUCCESS",
          sessionkey: "session-123",
          GatewayPageURL: "https://sandbox.sslcommerz.com/EasyCheckOut/test",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;

    const result = await initiateSslCommerzSession(sandboxConfig, initInput, mockFetch);
    assert.equal(seenUrl, "https://sandbox.sslcommerz.com/gwprocess/v4/api.php");
    assert.equal(seenInit?.method, "POST");
    assert.equal(result.gatewayPageUrl, "https://sandbox.sslcommerz.com/EasyCheckOut/test");
    assert.equal(result.sessionKey, "session-123");
  });

  it("throws the gateway failure reason when session creation fails", async () => {
    const mockFetch = (async () =>
      new Response(
        JSON.stringify({ status: "FAILED", failedreason: "Store Credential Error" }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      )) as typeof fetch;

    await assert.rejects(
      initiateSslCommerzSession(sandboxConfig, initInput, mockFetch),
      /Store Credential Error/,
    );
  });

  it("surfaces a friendly message when the gateway reports a server error", async () => {
    const mockFetch = (async () =>
      new Response(
        JSON.stringify({
          success: false,
          message: "Server Error: An unexpected error occurred.",
          meta: { api_version: "v1" },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      )) as typeof fetch;

    await assert.rejects(
      initiateSslCommerzSession(sandboxConfig, initInput, mockFetch),
      /temporarily unavailable/,
    );
  });

  it("throws when the gateway omits GatewayPageURL", async () => {
    const mockFetch = (async () =>
      new Response(JSON.stringify({ status: "SUCCESS" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })) as typeof fetch;

    await assert.rejects(
      initiateSslCommerzSession(sandboxConfig, initInput, mockFetch),
      /temporarily unavailable/,
    );
  });
});

describe("validateSslCommerzPayment", () => {
  it("requests the validation API with the validation id and store credentials", async () => {
    let seenUrl = "";
    const mockFetch = (async (url: string | URL | Request) => {
      seenUrl = String(url);
      return new Response(
        JSON.stringify({ status: "VALIDATED", tran_id: "EC-TEST-123", amount: "84.00", currency: "BDT" }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;

    const result = await validateSslCommerzPayment(sandboxConfig, "val-1", mockFetch);
    assert.equal(result.status, "VALIDATED");
    const requestUrl = new URL(seenUrl);
    assert.equal(requestUrl.origin + requestUrl.pathname, "https://sandbox.sslcommerz.com/validator/api/validationserverAPI.php");
    assert.equal(requestUrl.searchParams.get("val_id"), "val-1");
    assert.equal(requestUrl.searchParams.get("store_id"), "test_store_id");
    assert.equal(requestUrl.searchParams.get("format"), "json");
  });

  it("throws when validation cannot be completed", async () => {
    const mockFetch = (async () => {
      throw new Error("network down");
    }) as typeof fetch;
    await assert.rejects(
      validateSslCommerzPayment(sandboxConfig, "val-1", mockFetch),
      /Unable to verify the payment/,
    );
  });
});

describe("isVerifiedSslCommerzPayment", () => {
  const expected = { transactionId: "EC-TEST-123", amount: 84 };

  it("accepts VALID and VALIDATED responses matching tran id, currency, and amount", () => {
    assert.deepEqual(
      isVerifiedSslCommerzPayment(
        { status: "VALID", tran_id: "EC-TEST-123", amount: "84.00", currency: "BDT" },
        expected,
      ),
      { valid: true },
    );
    assert.deepEqual(
      isVerifiedSslCommerzPayment(
        { status: "VALIDATED", tran_id: "EC-TEST-123", amount: 84, currency_type: "BDT" },
        expected,
      ),
      { valid: true },
    );
  });

  it("rejects invalid statuses, mismatched transactions, amounts, or currencies", () => {
    assert.equal(
      isVerifiedSslCommerzPayment(
        { status: "INVALID_TRANSACTION", tran_id: "EC-TEST-123", amount: "84.00", currency: "BDT" },
        expected,
      ).valid,
      false,
    );
    assert.equal(
      isVerifiedSslCommerzPayment(
        { status: "VALID", tran_id: "OTHER", amount: "84.00", currency: "BDT" },
        expected,
      ).valid,
      false,
    );
    assert.equal(
      isVerifiedSslCommerzPayment(
        { status: "VALID", tran_id: "EC-TEST-123", amount: "80.00", currency: "BDT" },
        expected,
      ).valid,
      false,
    );
    assert.equal(
      isVerifiedSslCommerzPayment(
        { status: "VALID", tran_id: "EC-TEST-123", amount: "84.00", currency: "USD" },
        expected,
      ).valid,
      false,
    );
  });
});
