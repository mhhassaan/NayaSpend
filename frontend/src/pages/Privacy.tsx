import { LegalDocument } from "../components/LegalDocument";

/* Updated 2026-12-03 to match what the app does today: NayaPay-only Gmail search, links back to the source email,
   bill notices, statement uploads, shared merchant logos, onboarding progress, and the services that process data
   (Google, Cloudflare, Resend, DeepSeek). Keep this page in step with the code when any of those change. */
export function Privacy() {
  return <LegalDocument title="Privacy Policy" updated="2026-12-03" lead="Connecting an inbox is personal. Here is what NayaSpend reads, what it keeps, who helps run it, and how you stay in control." sections={[
    { id: "overview", title: "Your spending story stays yours", content: <>
      <p>NayaSpend turns your NayaPay activity into a clear monthly picture. This policy covers what it collects when you sign in, connect Gmail, upload a statement or log a purchase by hand, why it needs that, where it is kept and how you remove it.</p>
      <p>The short version: it reads NayaPay emails only, it can never send, change or delete an email, your data is never sold, and you can export or delete it whenever you like.</p>
    </> },
    { id: "signin", title: "Signing in", content: <>
      <p>You sign in with Google. NayaSpend receives your name, email address, profile picture and a Google account identifier (the "openid email profile" permission). It never sees your Google password. A signed, secure cookie keeps you signed in, and the Account page lists your active sessions so you can sign any of them out.</p>
    </> },
    { id: "gmail", title: "What connecting Gmail allows", content: <>
      <p>Connecting Gmail is optional and is a separate step with its own Google consent screen. NayaSpend asks for the Gmail read-only permission (https://www.googleapis.com/auth/gmail.readonly). Google describes this permission broadly, so to be plain about how it is used: NayaSpend only searches for messages sent from nayapay.com, and never opens anything else in your inbox. Read-only means it cannot send, edit, label or delete email.</p>
      <p>From each NayaPay email it keeps the transaction details (merchant, amount, date, money in or out, and the category it picks), the email's Gmail message ID and the time it arrived, so a transaction can link back to the original email in your own Gmail. If an email cannot be read automatically, a short excerpt is kept so you can check it. Bill reminder emails from NayaPay (for example an internet bill) become entries on your Bills page. It also stores the address of the connected mailbox, and the access tokens Google issues, which are encrypted (AES-256-GCM) before they are saved.</p>
    </> },
    { id: "data", title: "The other data you bring", content: <>
      <p>Statement uploads provide the date, description and amount of each row; NayaSpend keeps the transactions you import, not the file. Purchases you log by hand keep the merchant, amount, date, direction, category and any note you add.</p>
      <p>It also keeps what you set up in the app: category corrections and rules, budgets, bills, subscriptions, alert preferences, and your setup progress (which steps and tips you have seen). Please avoid adding sensitive details a spending record does not need.</p>
    </> },
    { id: "logos", title: "Merchant logos", content: <>
      <p>NayaPay emails often include a merchant's logo. NayaSpend saves each logo image once and shows it to everyone who shops at that merchant. A logo is the merchant's public brand image; it is stored without any link to you or your transactions.</p>
    </> },
    { id: "purpose", title: "Why this information is needed", content: <>
      <p>Transactions power your categories, budgets, bills, subscriptions, totals and trends. Your corrections teach the app how you like things sorted, for your account only. Account details tie those records to you. The Gmail tokens let new NayaPay emails arrive on their own while your permission stands.</p>
      <p>Statements and hand-logged purchases fill in what email capture misses. You choose which sources to use.</p>
    </> },
    { id: "helpers", title: "Who helps run it", content: <>
      <p>A few services process data so the app can work. Each one gets only what its job needs:</p>
      <ul className="lg-list">
        <li><b>Google</b> handles sign-in and, if you connect it, Gmail access, under Google's own policies.</li>
        <li><b>Cloudflare</b> hosts the app and stores its database and the shared logo images.</li>
        <li><b>Resend</b> delivers alert emails (such as a budget or bill reminder) if you turn them on. It receives your email address and the alert text.</li>
        <li><b>DeepSeek</b> suggests a category for a merchant the app does not recognise, and helps read an email the app could not parse. It receives the merchant name, or that email excerpt with email addresses and long numbers removed. It does not receive your name or account details.</li>
      </ul>
      <p>NayaSpend's use of information received from Google APIs follows the Google API Services User Data Policy, including its Limited Use requirements.</p>
    </> },
    { id: "storage", title: "How your information is kept", content: <>
      <p>Records live in a Cloudflare database. Access is limited to what is needed to run and maintain the service, and Gmail tokens are encrypted at rest. No storage is completely risk-free, so please keep your Google account and devices secure too.</p>
      <p>Records are kept while you use NayaSpend, unless you delete them sooner. Routine backups expire on their own schedule after deletion.</p>
    </> },
    { id: "sharing", title: "No selling. No ads.", content: <>
      <p>Your spending data is never sold, rented or used for advertising, and it is not shared with NayaPay. Beyond the helpers listed above, it is shared with no one unless the law requires it. Connecting Gmail lets NayaSpend read your NayaPay emails; it does not let anyone else see your spending.</p>
    </> },
    { id: "control", title: "Disconnect, export or delete", content: <>
      <p>You can disconnect Gmail from the Account page, or revoke access in your Google Account's third-party connections. Either stops future reading. Disconnecting does not erase transactions already imported, and nothing NayaSpend deletes touches your original emails.</p>
      <p>The Account page lets you export your transactions as CSV or JSON, and delete your data: transactions, budgets, bills, subscriptions, rules, capture history, alert preferences and the Gmail connection. To also remove your sign-in account itself, ask through the project's GitHub (see <a href="#contact">Questions are welcome</a>).</p>
    </> },
    { id: "children", title: "A note about children", content: <>
      <p>NayaSpend is not meant for children under 13, or below the age at which they can consent to data processing where they live. I do not knowingly collect their information. If you believe a child has signed up, contact me through the project's GitHub and I will remove it.</p>
    </> },
    { id: "changes", title: "When this policy changes", content: <>
      <p>If the way NayaSpend handles data changes, this page is updated with a new date. Material changes will be explained in the app before they take effect where practical, and any new permission will ask for your consent.</p>
    </> },
    { id: "contact", title: "Questions are welcome", content: <>
      <p>For privacy questions, corrections, a copy of your records or deletion of your account, contact me through the project's GitHub. Ask for a private contact route before sharing anything personal; never post statements, tokens or account details publicly.</p>
    </> },
  ]} />;
}
