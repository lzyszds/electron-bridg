/**
 * Single source of truth for all Pure-B H5 routes (Phase 1 W5 + Phase 2 W6 + Phase 3 W7/W8).
 * Must stay 1-to-1 aligned with Android W3/W6/W8 (ModuleWebApiRequestV2),
 * iOS W3/W6/W8 (QQLinkModuleWebApiRequestV2), and real Pure-B Go backend services.
 */
export const PUREB_ROUTE_TABLE_VERSION = 3;

export type PureBRouteCategory =
  | "READ"
  | "WRITE"
  | "FUNDS_SECURITY"
  | "ANONYMOUS_AUTH"
  | "FROZEN_APPEAL";

export interface PureBRouteSpec {
  method: "GET" | "POST" | "PUT";
  path: string;
  category: PureBRouteCategory;
  requiresIdempotencyKey?: boolean;
  allowAnonymousDualMode?: boolean;
}

export const PUREB_PHASE1_ROUTES: readonly PureBRouteSpec[] = Object.freeze([
  // Common & Membership
  {
    method: "GET",
    path: "/v1/common/getConfig",
    category: "READ",
    allowAnonymousDualMode: true,
  },
  { method: "GET", path: "/v1/membership/center", category: "READ" },
  { method: "GET", path: "/v1/membership/rules", category: "READ" },
  { method: "GET", path: "/v1/membership/display-settings", category: "READ" },
  {
    method: "PUT",
    path: "/v1/membership/display-settings",
    category: "WRITE",
  },
  { method: "GET", path: "/v1/membership/growth-metrics", category: "READ" },

  // Social public post share (READ with anonymous dual-mode — works in WebView & external browser)
  {
    method: "GET",
    path: "/v1/social/public/posts/{id}",
    category: "READ",
    allowAnonymousDualMode: true,
  },

  // Complaint & File Upload
  {
    method: "POST",
    path: "/v1/reports",
    category: "WRITE",
    requiresIdempotencyKey: true,
  },
  {
    method: "POST",
    path: "/qqchat/v1/assets/files/aws-upload",
    category: "WRITE",
  },
  {
    method: "GET",
    path: "/qqchat/v1/assets/files/preview",
    category: "READ",
  },

  // Fund Password, Biometrics & Security Verification
  {
    method: "GET",
    path: "/qqchat/v1/assets/fund-password/status",
    category: "FUNDS_SECURITY",
  },
  {
    method: "POST",
    path: "/qqchat/v1/assets/fund-password/verify",
    category: "FUNDS_SECURITY",
    requiresIdempotencyKey: true,
  },
  {
    method: "POST",
    path: "/qqchat/v1/assets/fund-password/email-code",
    category: "FUNDS_SECURITY",
    requiresIdempotencyKey: true,
  },
  {
    method: "POST",
    path: "/qqchat/v1/assets/fund-password/reset",
    category: "FUNDS_SECURITY",
    requiresIdempotencyKey: true,
  },
  {
    method: "GET",
    path: "/qqchat/v1/assets/biometrics/challenge",
    category: "FUNDS_SECURITY",
  },
  {
    method: "POST",
    path: "/qqchat/v1/assets/biometrics/verify",
    category: "FUNDS_SECURITY",
    requiresIdempotencyKey: true,
  },
  {
    method: "POST",
    path: "/qqchat/v1/assets/email-codes",
    category: "FUNDS_SECURITY",
    requiresIdempotencyKey: true,
  },
  {
    method: "POST",
    path: "/v1/me/security/whatsapp/send-code",
    category: "FUNDS_SECURITY",
    requiresIdempotencyKey: true,
  },

  // Logged-in Fund Password Appeal
  {
    method: "POST",
    path: "/v1/me/appeal/fund_password/submit",
    category: "WRITE",
    requiresIdempotencyKey: true,
  },
  { method: "POST", path: "/v1/me/appeal/status", category: "WRITE" },
  {
    method: "POST",
    path: "/v1/me/appeal/login_password/devices",
    category: "WRITE",
  },

  // Anonymous Login Password Recovery & Appeal
  {
    method: "POST",
    path: "/v1/auth/account-recovery-methods",
    category: "ANONYMOUS_AUTH",
  },
  {
    method: "POST",
    path: "/v1/auth/account-recoveries",
    category: "ANONYMOUS_AUTH",
  },
  {
    method: "POST",
    path: "/v1/auth/account-recoveries/{id}/verify",
    category: "ANONYMOUS_AUTH",
  },
  {
    method: "POST",
    path: "/v1/auth/account-recoveries/{id}/complete",
    category: "ANONYMOUS_AUTH",
  },
  {
    method: "POST",
    path: "/v1/auth/account-recoveries/{id}/delivery-status",
    category: "ANONYMOUS_AUTH",
  },
  {
    method: "POST",
    path: "/v1/auth/password-resets",
    category: "ANONYMOUS_AUTH",
  },
  {
    method: "POST",
    path: "/v1/security/pow/challenges",
    category: "ANONYMOUS_AUTH",
  },
  {
    method: "POST",
    path: "/v1/auth/appeal/login_password/init",
    category: "ANONYMOUS_AUTH",
    requiresIdempotencyKey: true,
  },
  {
    method: "POST",
    path: "/v1/auth/appeal/login_password/send-code",
    category: "ANONYMOUS_AUTH",
    requiresIdempotencyKey: true,
  },
  {
    method: "POST",
    path: "/v1/auth/appeal/login_password/assist/status",
    category: "ANONYMOUS_AUTH",
  },
  {
    method: "POST",
    path: "/v1/auth/appeal/login_password/devices",
    category: "ANONYMOUS_AUTH",
  },
  {
    method: "POST",
    path: "/v1/auth/appeal/login_password/submit",
    category: "ANONYMOUS_AUTH",
  },
  { method: "POST", path: "/v1/auth/appeal/status", category: "ANONYMOUS_AUTH" },

  // Wallet H5 Mounted Read Routes
  { method: "GET", path: "/qqchat/v1/assets/h5/wallet/qqPnDigits", category: "READ" },
  { method: "GET", path: "/qqchat/v1/assets/h5/wallet/qqPnRules", category: "READ" },
  { method: "GET", path: "/qqchat/v1/assets/h5/wallet/qqPnProducts", category: "READ" },
  {
    method: "GET",
    path: "/qqchat/v1/assets/h5/wallet/getPnChainSymbolsAndRules",
    category: "READ",
  },
  { method: "GET", path: "/qqchat/v1/assets/h5/wallet/getPnOrders", category: "READ" },
  {
    method: "POST",
    path: "/qqchat/v1/assets/h5/wallet/pnProducts",
    category: "READ",
  },
  {
    method: "GET",
    path: "/qqchat/v1/assets/h5/asstes/getCurrencyUnitList",
    category: "READ",
  },
  { method: "GET", path: "/qqchat/v1/assets/h5/asstes/getUserAssets", category: "READ" },
  { method: "POST", path: "/qqchat/v1/assets/h5/card/getcardlist", category: "READ" },
  { method: "GET", path: "/qqchat/v1/assets/h5/card/getcardapply", category: "READ" },
  { method: "GET", path: "/qqchat/v1/assets/h5/card/getcardtypes", category: "READ" },
  { method: "GET", path: "/qqchat/v1/assets/h5/card/getstatecitylist", category: "READ" },
  { method: "GET", path: "/qqchat/v1/assets/h5/card/getcitylist", category: "READ" },
  { method: "GET", path: "/qqchat/v1/assets/h5/card/getareacode", category: "READ" },
  { method: "GET", path: "/qqchat/v1/assets/h5/getGas/home", category: "READ" },
  { method: "GET", path: "/qqchat/v1/assets/h5/getGas/gasPrice", category: "READ" },
  { method: "GET", path: "/qqchat/v1/assets/h5/getGas/records", category: "READ" },
  { method: "GET", path: "/qqchat/v1/assets/h5/getGas/recordDetail", category: "READ" },
  { method: "GET", path: "/qqchat/v1/assets/h5/rebate/inviteCenter", category: "READ" },
  { method: "GET", path: "/qqchat/v1/assets/h5/rebate/inviteList", category: "READ" },
  { method: "GET", path: "/qqchat/v1/assets/h5/rebate/record", category: "READ" },
  { method: "GET", path: "/qqchat/v1/assets/h5/rebate/monthSummary", category: "READ" },
  {
    method: "GET",
    path: "/qqchat/v1/assets/h5/quickChange/getOrderLists",
    category: "READ",
  },
  {
    method: "GET",
    path: "/qqchat/v1/assets/h5/quickChange/getPaymentMethods",
    category: "READ",
  },
  {
    method: "GET",
    path: "/qqchat/v1/assets/h5/quickChange/queryexchangerate",
    category: "READ",
  },
  {
    method: "POST",
    path: "/qqchat/v1/assets/h5/quickChange/getPreviewquote",
    category: "READ",
  },
  {
    method: "GET",
    path: "/qqchat/v1/assets/h5/efw/getPhoneRechargeOrders",
    category: "READ",
  },
  { method: "GET", path: "/qqchat/v1/assets/h5/efw/getCountryList", category: "READ" },
  { method: "GET", path: "/qqchat/v1/assets/h5/efw/getProductList", category: "READ" },
  {
    method: "GET",
    path: "/qqchat/v1/assets/h5/efw/getBrandByCountry",
    category: "READ",
  },
  {
    method: "POST",
    path: "/qqchat/v1/assets/h5/bitget/getTopupBrands",
    category: "READ",
  },
  {
    method: "POST",
    path: "/qqchat/v1/assets/h5/bitget/lookupMobileNumber",
    category: "READ",
  },
  {
    method: "GET",
    path: "/qqchat/v1/assets/h5/honeybee/getProductList",
    category: "READ",
  },
  { method: "GET", path: "/qqchat/v1/assets/h5/user/getUserInfo", category: "READ" },
  { method: "GET", path: "/qqchat/v1/assets/h5/token/getExchangeRate", category: "READ" },
  {
    method: "GET",
    path: "/qqchat/v1/assets/h5/guarantee/getGuaranteeFeeStages",
    category: "READ",
  },
  {
    method: "POST",
    path: "/qqchat/v1/assets/h5/usShares/TradeFiTrading/GetSymbolList",
    category: "READ",
  },

  // Wallet H5 Mounted Write / Funds Security Routes
  {
    method: "POST",
    path: "/qqchat/v1/assets/h5/rebate/getBindInviteCode",
    category: "WRITE",
  },
  {
    method: "POST",
    path: "/qqchat/v1/assets/h5/rebate/bindInviteCode",
    category: "WRITE",
  },
  {
    method: "POST",
    path: "/qqchat/v1/assets/h5/wallet/qqPnLookupUser",
    category: "WRITE",
  },
  {
    method: "POST",
    path: "/qqchat/v1/assets/h5/wallet/pnSetDefault",
    category: "WRITE",
    requiresIdempotencyKey: true,
  },
  {
    method: "POST",
    path: "/qqchat/v1/assets/h5/wallet/pnDelete",
    category: "WRITE",
    requiresIdempotencyKey: true,
  },
  {
    method: "POST",
    path: "/qqchat/v1/assets/h5/wallet/qqPnPlaceAnOrder",
    category: "FUNDS_SECURITY",
    requiresIdempotencyKey: true,
  },
  {
    method: "POST",
    path: "/qqchat/v1/assets/h5/wallet/pnPlaceAnOrder",
    category: "FUNDS_SECURITY",
    requiresIdempotencyKey: true,
  },
  {
    method: "POST",
    path: "/qqchat/v1/assets/h5/guarantee/initiateGuarantee",
    category: "FUNDS_SECURITY",
    requiresIdempotencyKey: true,
  },
  {
    method: "POST",
    path: "/qqchat/v1/assets/h5/guarantee/guaranteeOperation",
    category: "FUNDS_SECURITY",
    requiresIdempotencyKey: true,
  },

  // -------------------- Phase 2 (W6, routeTableVersion: 2) --------------------
  // Frozen Account Ban Record & Unban Appeal (`FROZEN_APPEAL` restricted token)
  {
    method: "POST",
    path: "/v1/me/users/block-detail",
    category: "FROZEN_APPEAL",
  },
  {
    method: "POST",
    path: "/v1/me/unban-appeals/uploads",
    category: "FROZEN_APPEAL",
  },
  {
    method: "POST",
    path: "/v1/me/unban-appeals",
    category: "FROZEN_APPEAL",
    requiresIdempotencyKey: true,
  },

  // User Feedback & Merchant Application (ACTIVE USER Bearer, mandatory 16-96 char Idempotency-Key)
  {
    method: "POST",
    path: "/v1/me/feedback",
    category: "WRITE",
    requiresIdempotencyKey: true,
  },
  {
    method: "POST",
    path: "/v1/me/merchant-applications",
    category: "WRITE",
    requiresIdempotencyKey: true,
  },

  // Activity Center (Notification Service, authenticated USER Bearer + Accept-Language)
  {
    method: "POST",
    path: "/v1/notifications/activities/list",
    category: "READ",
  },
  {
    method: "POST",
    path: "/v1/notifications/activities/get",
    category: "READ",
  },

  // Public User / Group Share Cards (Social Service, opaque token create + anonymous GET)
  {
    method: "POST",
    path: "/v1/social/public/cards",
    category: "WRITE",
  },
  {
    method: "GET",
    path: "/v1/social/public/cards/{public_uuid}",
    category: "READ",
    allowAnonymousDualMode: true,
  },

  // Wallet Security Policy, Dedicated Security Email Codes & UCard CVV
  {
    method: "GET",
    path: "/qqchat/v1/assets/h5/user/getUserSecurityPolicy",
    category: "READ",
  },
  {
    method: "POST",
    path: "/qqchat/v1/assets/h5/card/getcardconfidential",
    category: "FUNDS_SECURITY",
    requiresIdempotencyKey: true,
  },
  {
    method: "POST",
    path: "/qqchat/v1/assets/google-2fa/email-code",
    category: "FUNDS_SECURITY",
    requiresIdempotencyKey: true,
  },
  {
    method: "POST",
    path: "/qqchat/v1/assets/security-policy/email-code",
    category: "FUNDS_SECURITY",
    requiresIdempotencyKey: true,
  },
  {
    method: "POST",
    path: "/qqchat/v1/assets/biometrics/email-code",
    category: "FUNDS_SECURITY",
    requiresIdempotencyKey: true,
  },

  // -------------------- Phase 3 (W7+W8, routeTableVersion: 3) --------------------
  // 1. W7 Control & Reconciliation (2 READ)
  {
    method: "GET",
    path: "/qqchat/v1/assets/h5/orders/by-idempotency-key/{key}",
    category: "READ",
  },
  {
    method: "GET",
    path: "/qqchat/v1/assets/h5/security-requirements",
    category: "READ",
  },

  // 2. Guarantee Reads (3 READ)
  {
    method: "GET",
    path: "/qqchat/v1/assets/h5/guarantee/getGuaranteeDetail",
    category: "READ",
  },
  {
    method: "GET",
    path: "/qqchat/v1/assets/h5/guarantee/getGuaranteeOrders",
    category: "READ",
  },
  {
    method: "GET",
    path: "/qqchat/v1/assets/h5/guarantee/getMyGuaranteeOrders",
    category: "READ",
  },

  // 3. U-Card (11 READ + 2 WRITE + 5 FUNDS_SECURITY)
  {
    method: "GET",
    path: "/qqchat/v1/assets/h5/card/getcardbalance",
    category: "READ",
  },
  {
    method: "GET",
    path: "/qqchat/v1/assets/h5/card/getcarddetail",
    category: "READ",
  },
  {
    method: "GET",
    path: "/qqchat/v1/assets/h5/card/getcardnumber",
    category: "READ",
  },
  {
    method: "GET",
    path: "/qqchat/v1/assets/h5/card/getcardorderlist",
    category: "READ",
  },
  {
    method: "GET",
    path: "/qqchat/v1/assets/h5/card/getcardorderdetail",
    category: "READ",
  },
  {
    method: "GET",
    path: "/qqchat/v1/assets/h5/card/getrechargequote",
    category: "READ",
  },
  {
    method: "GET",
    path: "/qqchat/v1/assets/h5/card/getholderdetail",
    category: "READ",
  },
  {
    method: "GET",
    path: "/qqchat/v1/assets/h5/card/getopencardlog",
    category: "READ",
  },
  {
    method: "GET",
    path: "/qqchat/v1/assets/h5/cardHolder/getholderlist",
    category: "READ",
  },
  {
    method: "POST",
    path: "/qqchat/v1/assets/h5/cardHolder/getproductlist",
    category: "READ",
  },
  {
    method: "GET",
    path: "/qqchat/v1/assets/h5/token/getSupportedChainCoinList",
    category: "READ",
  },
  {
    method: "POST",
    path: "/qqchat/v1/assets/h5/token/exchangeToken",
    category: "FUNDS_SECURITY",
    requiresIdempotencyKey: true,
  },
  {
    method: "POST",
    path: "/qqchat/v1/assets/h5/card/rechargecard",
    category: "FUNDS_SECURITY",
    requiresIdempotencyKey: true,
  },
  {
    method: "POST",
    path: "/qqchat/v1/assets/h5/card/updatecardstatus",
    category: "FUNDS_SECURITY",
    requiresIdempotencyKey: true,
  },
  {
    method: "POST",
    path: "/qqchat/v1/assets/h5/card/deletecard",
    category: "FUNDS_SECURITY",
    requiresIdempotencyKey: true,
  },
  {
    method: "POST",
    path: "/qqchat/v1/assets/h5/card/disableholder",
    category: "FUNDS_SECURITY",
    requiresIdempotencyKey: true,
  },
  {
    method: "POST",
    path: "/qqchat/v1/assets/h5/cardHolder/createholder",
    category: "WRITE",
    requiresIdempotencyKey: true,
  },
  {
    method: "POST",
    path: "/qqchat/v1/assets/h5/cardHolder/updateholder",
    category: "WRITE",
    requiresIdempotencyKey: true,
  },
  {
    method: "POST",
    path: "/qqchat/v1/assets/h5/cardHolder/virtualcreate",
    category: "FUNDS_SECURITY",
    requiresIdempotencyKey: true,
  },

  // 4. QuickChange (8 READ + 10 WRITE + 7 FUNDS_SECURITY)
  {
    method: "GET",
    path: "/qqchat/v1/assets/h5/common/getCountryList",
    category: "READ",
  },
  {
    method: "GET",
    path: "/qqchat/v1/assets/h5/quickChange/getSupportedCountries",
    category: "READ",
  },
  {
    method: "GET",
    path: "/qqchat/v1/assets/h5/quickChange/getPayeeDetail",
    category: "READ",
  },
  {
    method: "GET",
    path: "/qqchat/v1/assets/h5/quickChange/getPayeeByMethodAccount",
    category: "READ",
  },
  {
    method: "GET",
    path: "/qqchat/v1/assets/h5/quickChange/getPaymenList",
    category: "READ",
  },
  {
    method: "GET",
    path: "/qqchat/v1/assets/h5/quickChange/getPayeeAccountForm",
    category: "READ",
  },
  {
    method: "GET",
    path: "/qqchat/v1/assets/h5/quickChange/productFieldDefinition",
    category: "READ",
  },
  {
    method: "GET",
    path: "/qqchat/v1/assets/h5/quickChange/getPaymentModelDetailById",
    category: "READ",
  },
  {
    method: "POST",
    path: "/qqchat/v1/assets/h5/quickChange/addPayeeBankAccount",
    category: "WRITE",
    requiresIdempotencyKey: true,
  },
  {
    method: "POST",
    path: "/qqchat/v1/assets/h5/quickChange/createAccount",
    category: "WRITE",
    requiresIdempotencyKey: true,
  },
  {
    method: "POST",
    path: "/qqchat/v1/assets/h5/quickChange/updateAccount",
    category: "WRITE",
    requiresIdempotencyKey: true,
  },
  {
    method: "POST",
    path: "/qqchat/v1/assets/h5/quickChange/createBankPayeeAccount",
    category: "WRITE",
    requiresIdempotencyKey: true,
  },
  {
    method: "POST",
    path: "/qqchat/v1/assets/h5/quickChange/updateBankPayeeAccount",
    category: "WRITE",
    requiresIdempotencyKey: true,
  },
  {
    method: "POST",
    path: "/qqchat/v1/assets/h5/quickChange/createWalletPayeeAccount",
    category: "WRITE",
    requiresIdempotencyKey: true,
  },
  {
    method: "POST",
    path: "/qqchat/v1/assets/h5/quickChange/updateWalletPayeeAccount",
    category: "WRITE",
    requiresIdempotencyKey: true,
  },
  {
    method: "POST",
    path: "/qqchat/v1/assets/h5/quickChange/removePayeeWalletAccount",
    category: "WRITE",
    requiresIdempotencyKey: true,
  },
  {
    method: "POST",
    path: "/qqchat/v1/assets/h5/quickChange/createTouchNGOAccount",
    category: "WRITE",
    requiresIdempotencyKey: true,
  },
  {
    method: "POST",
    path: "/qqchat/v1/assets/h5/quickChange/updateTouchNGOAccount",
    category: "WRITE",
    requiresIdempotencyKey: true,
  },
  {
    method: "POST",
    path: "/qqchat/v1/assets/h5/quickChange/confirmReceived",
    category: "FUNDS_SECURITY",
    requiresIdempotencyKey: true,
  },
  {
    method: "POST",
    path: "/qqchat/v1/assets/h5/quickChange/submitLockOrder",
    category: "FUNDS_SECURITY",
    requiresIdempotencyKey: true,
  },
  {
    method: "POST",
    path: "/qqchat/v1/assets/h5/quickChange/submitQuickChangeOrder",
    category: "FUNDS_SECURITY",
    requiresIdempotencyKey: true,
  },
  {
    method: "POST",
    path: "/qqchat/v1/assets/h5/quickChange/confirmQuickChangeOrder",
    category: "FUNDS_SECURITY",
    requiresIdempotencyKey: true,
  },
  {
    method: "POST",
    path: "/qqchat/v1/assets/h5/quickChange/addPaymentModel",
    category: "FUNDS_SECURITY",
    requiresIdempotencyKey: true,
  },
  {
    method: "POST",
    path: "/qqchat/v1/assets/h5/quickChange/updatePaymentModel",
    category: "FUNDS_SECURITY",
    requiresIdempotencyKey: true,
  },
  {
    method: "POST",
    path: "/qqchat/v1/assets/h5/quickChange/deletePaymentModel",
    category: "FUNDS_SECURITY",
    requiresIdempotencyKey: true,
  },

  // 5. Phone Recharge / Top-Up (3 READ + 2 FUNDS_SECURITY)
  {
    method: "GET",
    path: "/qqchat/v1/assets/h5/bitget/getCountries",
    category: "READ",
  },
  {
    method: "POST",
    path: "/qqchat/v1/assets/h5/bitget/getOperatorsAndServices",
    category: "READ",
  },
  {
    method: "POST",
    path: "/qqchat/v1/assets/h5/bitget/getProducts",
    category: "READ",
  },
  {
    method: "POST",
    path: "/qqchat/v1/assets/h5/efw/phoneRecharge",
    category: "FUNDS_SECURITY",
    requiresIdempotencyKey: true,
  },
  {
    method: "POST",
    path: "/qqchat/v1/assets/h5/honeybee/charge",
    category: "FUNDS_SECURITY",
    requiresIdempotencyKey: true,
  },

  // 6. QQGas (2 FUNDS_SECURITY)
  {
    method: "POST",
    path: "/qqchat/v1/assets/h5/getGas/recharge",
    category: "FUNDS_SECURITY",
    requiresIdempotencyKey: true,
  },
  {
    method: "POST",
    path: "/qqchat/v1/assets/h5/getGas/withdraw",
    category: "FUNDS_SECURITY",
    requiresIdempotencyKey: true,
  },

  // 7. Marketing & Agent (4 READ + 1 WRITE + 2 FUNDS_SECURITY)
  {
    method: "GET",
    path: "/qqchat/v1/assets/h5/activities/inviteTier/home",
    category: "READ",
  },
  {
    method: "GET",
    path: "/qqchat/v1/assets/h5/activities/inviteTier/invitees",
    category: "READ",
  },
  {
    method: "GET",
    path: "/qqchat/v1/assets/h5/activities/inviteTier/rules",
    category: "READ",
  },
  {
    method: "POST",
    path: "/qqchat/v1/assets/h5/activities/inviteTier/claim",
    category: "FUNDS_SECURITY",
    requiresIdempotencyKey: true,
  },
  {
    method: "GET",
    path: "/qqchat/v1/assets/h5/activities/scanReward/home",
    category: "READ",
  },
  {
    method: "POST",
    path: "/qqchat/v1/assets/h5/activities/scanReward/claim",
    category: "FUNDS_SECURITY",
    requiresIdempotencyKey: true,
  },
  {
    method: "POST",
    path: "/qqchat/v1/assets/h5/agent/merchant/apply",
    category: "WRITE",
    requiresIdempotencyKey: true,
  },
]);

export const PUREB_ROUTES = PUREB_PHASE1_ROUTES;
