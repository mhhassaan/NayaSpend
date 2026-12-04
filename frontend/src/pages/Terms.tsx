import { Link } from "react-router-dom";
import { LegalDocument } from "../components/LegalDocument";

export function Terms() {
  return <LegalDocument title="Terms of Service" updated="2026-12-03" lead="A few clear boundaries for a small, personal spending companion. Here is what you can expect, and what I ask in return." sections={[
    { id: "companion", title: "A companion, with clear boundaries", content: <>
      <p>I built NayaSpend for my own spending, then opened it up for others. It sorts your NayaPay transactions into categories, budgets, bills, subscriptions and trends. It is not a bank, a payment service or a place to hold money, and it cannot move your money.</p>
      <p>NayaSpend is independent: it is not affiliated with, endorsed by, or an official product of NayaPay. Nothing here is financial, investment, tax or legal advice. Your decisions stay yours.</p>
    </> },
    { id: "using", title: "Using it thoughtfully", content: <>
      <p>By signing in, you agree to these terms. Use NayaSpend only with Google accounts, emails and statements you own or are allowed to use. Keep your sign-in secure, and tell me through the project's GitHub if you think someone else has got into your account.</p>
      <p>Please do not use it for anything unlawful, upload harmful files, try to reach other people's data, get around its access controls or overload the service.</p>
    </> },
    { id: "connections", title: "Your inbox, your permission", content: <>
      <p>Connecting Gmail is optional. It uses read-only access, only for NayaPay emails, and only after you agree on Google's own screen. You can disconnect at any time. The <Link to="/privacy#gmail">Privacy Policy</Link> explains exactly what is read and kept.</p>
    </> },
    { id: "ownership", title: "Your data stays yours", content: <>
      <p>You keep ownership of your emails, statements and spending records. You let NayaSpend store and process them only to run the app for you, and you can export or delete them from the Account page.</p>
    </> },
    { id: "accuracy", title: "Check the numbers that matter", content: <>
      <p>NayaSpend reads emails and statements automatically, and suggests categories, sometimes with an AI helper. Any of that can be wrong: an email can be missed, a category can be off, a bill notice can be read incorrectly, a trend can be incomplete. Check important amounts against NayaPay or your statement before you rely on them.</p>
    </> },
    { id: "availability", title: "One person, doing their best", content: <>
      <p>This is an independent personal project, not a company with a support team. I try to keep it running and useful, but cannot promise it will always be available, that I will reply by a certain time, or that every feature will stay. Features may change, pause or end; where practical, I will give notice of a significant change.</p>
    </> },
    { id: "responsibility", title: "A fair word about responsibility", content: <>
      <p>NayaSpend is provided as it is, without a promise that it is error-free or right for every purpose. As far as the law allows, I am not responsible for losses caused by outages, missing or incorrect records, lost data, or decisions made using it, including indirect losses.</p>
      <p>This does not remove any responsibility that cannot legally be excluded, or any rights you have under the law where you live. Please do not treat a personal project as your only record of your money.</p>
    </> },
    { id: "leaving", title: "You can leave at any time", content: <>
      <p>You may stop using NayaSpend whenever you like. The <Link to="/privacy#control">Privacy Policy</Link> explains how to disconnect Gmail, export your records and delete your data.</p>
      <p>I may limit or end access to an account that is used abusively, puts the service at risk or breaks these terms. I may also close the project; where practical, I will explain why and give you time to export your records first.</p>
    </> },
    { id: "changes", title: "If these terms change", content: <>
      <p>These terms may change as the project grows. The current version always lives here with its date. For a material change, I will give notice in the app before it takes effect where practical. If you do not agree, you can stop using NayaSpend and delete your data; using it after the change means you accept it.</p>
    </> },
    { id: "contact", title: "A real person to contact", content: <>
      <p>Questions about these terms go to me through the project's GitHub. There is no company support desk behind NayaSpend. For data requests and private contact, see the <Link to="/privacy#contact">Privacy Policy</Link>.</p>
    </> },
  ]} />;
}
