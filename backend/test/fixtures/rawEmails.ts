// Redacted Gmail API message JSON, one real NayaPay email per template (names,
// addresses, phone numbers, ids, tracking links and header signatures replaced;
// MIME structure, encodings and header shapes kept). Built from the owner's own
// mail; see the redaction notes in docs/BACKEND-AUDIT-capture.md.
import failedTransaction from "./raw/failed-transaction.json";
import cardAuthorization from "./raw/card-authorization.json";
import cashWithdrawal from "./raw/cash-withdrawal.json";
import topupReversed from "./raw/topup-reversed.json";
import receivedMoney from "./raw/received-money.json";
import mtagRecharge from "./raw/mtag-recharge.json";
import spendOpenaiFx1 from "./raw/spend-openai-fx-1.json";
import spendOpenaiFx2 from "./raw/spend-openai-fx-2.json";
import spendFoodpanda from "./raw/spend-foodpanda.json";
import spendPosGoLahore from "./raw/spend-pos-golahore.json";
import bundleSubscription from "./raw/bundle-subscription.json";
import ptclBill from "./raw/ptcl-bill.json";
import billPaid from "./raw/bill-paid.json";
import trafficChallan from "./raw/traffic-challan.json";
import refund from "./raw/refund.json";

export const RAW_EMAILS = {
  "failed-transaction": failedTransaction,
  "card-authorization": cardAuthorization,
  "cash-withdrawal": cashWithdrawal,
  "topup-reversed": topupReversed,
  "received-money": receivedMoney,
  "mtag-recharge": mtagRecharge,
  "spend-openai-fx-1": spendOpenaiFx1,
  "spend-openai-fx-2": spendOpenaiFx2,
  "spend-foodpanda": spendFoodpanda,
  "spend-pos-golahore": spendPosGoLahore,
  "bundle-subscription": bundleSubscription,
  "ptcl-bill": ptclBill,
  "bill-paid": billPaid,
  "traffic-challan": trafficChallan,
  refund,
} as const;

export type RawEmailName = keyof typeof RAW_EMAILS;
