import { env } from "../config/env.js";
import { HttpError } from "../middleware/errorHandler.js";

export interface SslCommerzConfig {
  storeId: string;
  storePassword: string;
  sandbox: boolean;
}

export interface SslCommerzEndpoints {
  initUrl: string;
  validationUrl: string;
}

export interface SslCommerzInitInput {
  totalAmount: number;
  currency: string;
  transactionId: string;
  successUrl: string;
  failUrl: string;
  cancelUrl: string;
  ipnUrl: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  customerAddress: string;
  customerCity: string;
  customerPostcode: string;
  customerCountry: string;
  productName: string;
  productCategory: string;
  productProfile: string;
  valueA?: string;
  valueB?: string;
}

export interface SslCommerzInitResponse {
  status?: string;
  failedreason?: string;
  sessionkey?: string;
  GatewayPageURL?: string;
  [key: string]: unknown;
}

export interface SslCommerzValidationResponse {
  status?: string;
  tran_id?: string;
  amount?: string | number;
  currency?: string;
  currency_type?: string;
  currency_amount?: string | number;
  bank_tran_id?: string;
  card_type?: string;
  card_brand?: string;
  card_no?: string;
  store_amount?: string | number;
  [key: string]: unknown;
}

export interface SslCommerzVerificationResult {
  valid: boolean;
  reason?: string;
}

const REQUEST_TIMEOUT_MS = 20_000;

function clampField(value: string, maxLength: number): string {
  return value.trim().slice(0, maxLength);
}

export function getSslCommerzConfig(): SslCommerzConfig {
  if (!env.SSLCOMMERZ_STORE_ID || !env.SSLCOMMERZ_STORE_PASSWORD) {
    throw new HttpError(
      503,
      "Online payment is not configured on the server. Add the SSLCommerz store credentials and try again.",
    );
  }
  return {
    storeId: env.SSLCOMMERZ_STORE_ID,
    storePassword: env.SSLCOMMERZ_STORE_PASSWORD,
    sandbox: env.SSLCOMMERZ_IS_SANDBOX,
  };
}

export function getSslCommerzEndpoints(config: SslCommerzConfig): SslCommerzEndpoints {
  const base = config.sandbox
    ? "https://sandbox.sslcommerz.com"
    : "https://securepay.sslcommerz.com";
  return {
    initUrl: `${base}/gwprocess/v4/api.php`,
    validationUrl: `${base}/validator/api/validationserverAPI.php`,
  };
}

export function buildSslCommerzInitParams(
  config: SslCommerzConfig,
  input: SslCommerzInitInput,
): URLSearchParams {
  const params = new URLSearchParams({
    store_id: config.storeId,
    store_passwd: config.storePassword,
    total_amount: input.totalAmount.toFixed(2),
    currency: clampField(input.currency, 3),
    tran_id: clampField(input.transactionId, 30),
    success_url: input.successUrl,
    fail_url: input.failUrl,
    cancel_url: input.cancelUrl,
    ipn_url: input.ipnUrl,
    cus_name: clampField(input.customerName, 50),
    cus_email: clampField(input.customerEmail, 50),
    cus_add1: clampField(input.customerAddress, 50),
    cus_city: clampField(input.customerCity, 50),
    cus_postcode: clampField(input.customerPostcode, 30),
    cus_country: clampField(input.customerCountry, 50),
    cus_phone: clampField(input.customerPhone, 20),
    shipping_method: "NO",
    num_of_item: "1",
    product_name: clampField(input.productName, 255),
    product_category: clampField(input.productCategory, 100),
    product_profile: clampField(input.productProfile, 100),
  });
  if (input.valueA) params.set("value_a", input.valueA);
  if (input.valueB) params.set("value_b", input.valueB);
  return params;
}

export async function initiateSslCommerzSession(
  config: SslCommerzConfig,
  input: SslCommerzInitInput,
  fetchImpl: typeof fetch = fetch,
): Promise<{
  gatewayPageUrl: string;
  sessionKey: string | null;
  response: SslCommerzInitResponse;
}> {
  const { initUrl } = getSslCommerzEndpoints(config);
  let response: Response;
  try {
    response = await fetchImpl(initUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body: buildSslCommerzInitParams(config, input),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    throw new Error("Unable to reach the payment gateway. Please try again.");
  }

  let data: SslCommerzInitResponse;
  try {
    data = (await response.json()) as SslCommerzInitResponse;
  } catch {
    throw new Error("The payment gateway returned an invalid response.");
  }

  if (data.status === "SUCCESS" && typeof data.GatewayPageURL === "string" && data.GatewayPageURL) {
    return {
      gatewayPageUrl: data.GatewayPageURL,
      sessionKey: typeof data.sessionkey === "string" ? data.sessionkey : null,
      response: data,
    };
  }

  const failedReason =
    typeof data.failedreason === "string" && data.failedreason.trim()
      ? data.failedreason.trim()
      : typeof data.message === "string" && data.message.trim()
        ? data.message.trim()
        : "";
  if (failedReason && !/server error|unexpected error/i.test(failedReason)) {
    throw new Error(failedReason);
  }
  if (!response.ok) {
    throw new Error(`Payment gateway request failed (${response.status})`);
  }
  throw new Error("The payment gateway is temporarily unavailable. Please try again in a moment.");
}

export async function validateSslCommerzPayment(
  config: SslCommerzConfig,
  validationId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<SslCommerzValidationResponse> {
  const { validationUrl } = getSslCommerzEndpoints(config);
  const params = new URLSearchParams({
    val_id: validationId,
    store_id: config.storeId,
    store_passwd: config.storePassword,
    format: "json",
  });

  let response: Response;
  try {
    response = await fetchImpl(`${validationUrl}?${params.toString()}`, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    throw new Error("Unable to verify the payment with the gateway. Please try again.");
  }

  let data: SslCommerzValidationResponse;
  try {
    data = (await response.json()) as SslCommerzValidationResponse;
  } catch {
    throw new Error("The payment gateway returned an invalid verification response.");
  }

  if (!response.ok) {
    throw new Error(`Payment verification failed (${response.status})`);
  }

  return data;
}

export function isVerifiedSslCommerzPayment(
  validation: SslCommerzValidationResponse,
  expected: { transactionId: string; amount: number; currency?: string },
): SslCommerzVerificationResult {
  const status = typeof validation.status === "string" ? validation.status.toUpperCase() : "";
  if (status !== "VALID" && status !== "VALIDATED") {
    return { valid: false, reason: `Gateway validation status was ${validation.status ?? "missing"}` };
  }

  if (validation.tran_id !== expected.transactionId) {
    return { valid: false, reason: "Gateway transaction reference does not match this payment" };
  }

  const expectedCurrency = (expected.currency ?? "BDT").toUpperCase();
  const returnedCurrency = String(
    validation.currency ?? validation.currency_type ?? "",
  ).toUpperCase();
  if (returnedCurrency !== expectedCurrency) {
    return { valid: false, reason: "Gateway currency does not match this payment" };
  }

  const rawAmount = validation.amount ?? validation.currency_amount;
  const verifiedAmount = typeof rawAmount === "number" ? rawAmount : Number(rawAmount);
  if (!Number.isFinite(verifiedAmount) || Math.abs(verifiedAmount - expected.amount) > 0.01) {
    return { valid: false, reason: "Gateway amount does not match this payment" };
  }

  return { valid: true };
}
