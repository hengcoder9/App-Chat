import type { PlanId } from "@/lib/types";
import type { Entry } from "./index";

/** Plans and payment (components/Plans.tsx, LockedPage/LockedView, the KHQR checkout). */
export const billing = {
  plan: { en: "Plan", km: "ផែនការ" },
  pay: { en: "Pay", km: "បង់ប្រាក់" },

  // Counts and access labels (the plan pill, the status card)
  daysOne: { en: "{count} day", km: "{count} ថ្ងៃ" },
  daysMany: { en: "{count} days", km: "{count} ថ្ងៃ" },
  accessAdmin: { en: "Admin · full access", km: "អ្នកគ្រប់គ្រង · ប្រើបានពេញលេញ" },
  accessLifetime: { en: "Lifetime", km: "មួយជីវិត" },
  accessTrialMember: { en: "Trial: {days} left", km: "សាកល្បង៖ នៅសល់ {days}" },
  accessTrialAdmin: { en: "Trial, {days} left", km: "សាកល្បង នៅសល់ {days}" },
  accessPlanUntil: { en: "Plan until {date}", km: "ផែនការរហូតដល់ {date}" },
  accessPaidUntil: { en: "Paid until {date}", km: "បានបង់រហូតដល់ {date}" },
  accessExpired: { en: "Expired", km: "ផុតកំណត់" },

  // The plans screen
  trialEndedTitle: { en: "Your free trial has ended", km: "ការសាកល្បងឥតគិតថ្លៃរបស់អ្នកបានបញ្ចប់ហើយ" },
  planEndedTitle: { en: "Your plan has ended", km: "ផែនការរបស់អ្នកបានផុតកំណត់ហើយ" },
  lockedIntro: {
    en: "Choose a plan to open your chats again. Your Telegram accounts and Facebook Pages stay connected and keep receiving messages, so nothing is lost.",
    km: "សូមជ្រើសរើសផែនការ ដើម្បីបើកការសន្ទនារបស់អ្នកឡើងវិញ។ គណនី Telegram និងផេក Facebook របស់អ្នកនៅតែភ្ជាប់ ហើយបន្តទទួលសារ ដូច្នេះគ្មានអ្វីបាត់បង់ទេ។",
  },
  notSetUp: { en: "Payments aren't set up yet. Ask an admin.", km: "ការបង់ប្រាក់មិនទាន់បានរៀបចំនៅឡើយទេ។ សូមសួរអ្នកគ្រប់គ្រង។" },
  lifetimeThanks: { en: "You have lifetime access. There's nothing more to buy. Thank you!", km: "អ្នកអាចប្រើបានមួយជីវិត។ មិនចាំបាច់ទិញអ្វីបន្ថែមទៀតទេ។ សូមអរគុណ!" },
  addTime: { en: "Add time", km: "បន្ថែមរយៈពេល" },
  choosePlan: { en: "Choose a plan", km: "ជ្រើសរើសផែនការ" },
  pricesNote: {
    en: "Prices in US dollars. You pay once with KHQR (ABA or any bank app); nothing renews by itself.",
    km: "តម្លៃគិតជាដុល្លារអាមេរិក។ អ្នកបង់តែម្តងតាម KHQR (ABA ឬកម្មវិធីធនាគារណាមួយ)។ គ្មានការបន្តដោយស្វ័យប្រវត្តិទេ។",
  },
  pricesNoteTrial: {
    en: "A paid plan starts as soon as you pay; days left in your free trial aren't added to it.",
    km: "ផែនការបង់ប្រាក់ចាប់ផ្តើមភ្លាមៗពេលអ្នកបង់។ ថ្ងៃសាកល្បងដែលនៅសល់ មិនត្រូវបានបូកបញ្ចូលទេ។",
  },
  pricesNotePaid: {
    en: "Paying before your plan ends adds the new time after it.",
    km: "ការបង់មុនផែនការផុតកំណត់ នឹងបន្ថែមរយៈពេលថ្មីបន្ទាប់ពីផែនការបច្ចុប្បន្ន។",
  },

  // A payment still being waited for (card on the plans screen)
  yourPayment: { en: "Your payment", km: "ការបង់ប្រាក់របស់អ្នក" },
  paymentNeedsLook: { en: "Your payment needs a look", km: "ការបង់ប្រាក់របស់អ្នកត្រូវការពិនិត្យ" },
  paidAddingTime: { en: "Paid — adding your time…", km: "បានបង់ — កំពុងបន្ថែមរយៈពេល…" },
  checkingPayment: { en: "Checking your payment…", km: "កំពុងពិនិត្យការបង់ប្រាក់…" },
  couldntComplete: { en: "It couldn't be completed.", km: "មិនអាចបញ្ចប់បានទេ។" },
  reference: { en: "Reference", km: "លេខយោង" },
  openPaymentHint: { en: "{plan} · ${amount}. If you've paid, it shows here in a moment.", km: "{plan} · ${amount}។ បើអ្នកបានបង់ហើយ វានឹងបង្ហាញនៅទីនេះបន្តិចទៀត។" },
  showQr: { en: "Show QR", km: "បង្ហាញ QR" },
  dismiss: { en: "Dismiss", km: "បិទ" },
  underpaid: {
    en: "The amount paid was less than the plan's price. Contact an admin.",
    km: "ចំនួនទឹកប្រាក់ដែលបានបង់ តិចជាងតម្លៃផែនការ។ សូមទាក់ទងអ្នកគ្រប់គ្រង។",
  },

  // Status card
  currentPlan: { en: "Current plan", km: "ផែនការបច្ចុប្បន្ន" },
  freeTrial: { en: "Free trial", km: "សាកល្បងឥតគិតថ្លៃ" },
  paidPlan: { en: "Paid plan", km: "ផែនការបង់ប្រាក់" },
  admin: { en: "Admin", km: "អ្នកគ្រប់គ្រង" },
  freeTrialEnded: { en: "Free trial ended", km: "ការសាកល្បងបានបញ្ចប់" },
  planEnded: { en: "Plan ended", km: "ផែនការបានផុតកំណត់" },
  trialLeftEnds: { en: "{days} left · ends {date}", km: "នៅសល់ {days} · បញ្ចប់ {date}" },
  runsUntil: { en: "Runs until {date}", km: "ប្រើបានរហូតដល់ {date}" },
  fullAccessForever: { en: "Full access, forever.", km: "ប្រើបានពេញលេញ ជារៀងរហូត។" },
  endedOn: { en: "Ended {date}", km: "បានបញ្ចប់ {date}" },
  choosePlanToContinue: { en: "Choose a plan to continue.", km: "សូមជ្រើសរើសផែនការ ដើម្បីបន្ត។" },

  // Plan cards
  oncePerLifetime: { en: "One payment, yours forever", km: "បង់តែម្តង ប្រើបានជារៀងរហូត" },
  perMonth: { en: "${price} / month", km: "${price} / ខែ" },
  ariaOnce: { en: "once", km: "បង់តែម្តង" },
  ariaBestValue: { en: "best value", km: "តម្លៃល្អបំផុត" },
  bestValue: { en: "Best value", km: "តម្លៃល្អបំផុត" },
  savePct: { en: "Save {pct}%", km: "សន្សំ {pct}%" },
  choose: { en: "Choose", km: "ជ្រើសរើស" },

  // The KHQR sheet
  payTitle: { en: "Pay ${price} · {plan}", km: "បង់ ${price} · {plan}" },
  payLifetimeSub: { en: "One payment, lifetime access", km: "បង់តែម្តង ប្រើបានមួយជីវិត" },
  paySub: { en: "Added to your plan as soon as you've paid", km: "បន្ថែមទៅផែនការរបស់អ្នកភ្លាមៗ ពេលបង់រួច" },
  makingQr: { en: "Making your payment QR…", km: "កំពុងបង្កើត QR បង់ប្រាក់…" },
  couldntMakeQrStatus: { en: "Couldn't make the payment QR ({status}). Try again.", km: "មិនអាចបង្កើត QR បង់ប្រាក់បានទេ ({status})។ សូមសាកម្តងទៀត។" },
  tryAgainIn: { en: "Try again in {s} s", km: "សាកម្តងទៀតក្នុង {s} វិនាទី" },
  paidCameThrough: {
    en: "Your payment came through. This takes a moment; you can keep this open or come back later.",
    km: "បានទទួលការបង់ប្រាក់របស់អ្នកហើយ។ សូមរង់ចាំបន្តិច អ្នកអាចទុកផ្ទាំងនេះបើក ឬត្រឡប់មកវិញពេលក្រោយ។",
  },
  paidThanks: { en: "Paid — thank you!", km: "បានបង់ — សូមអរគុណ!" },
  nowLifetime: { en: "You now have lifetime access.", km: "ឥឡូវនេះ អ្នកអាចប្រើបានមួយជីវិត។" },
  planRunsUntil: { en: "Your plan runs until {date}.", km: "ផែនការរបស់អ្នកប្រើបានរហូតដល់ {date}។" },
  planUpdated: { en: "Your plan has been updated.", km: "ផែនការរបស់អ្នកត្រូវបានធ្វើបច្ចុប្បន្នភាព។" },
  openMyChats: { en: "Open my chats", km: "បើកការសន្ទនា" },
  paymentCouldntComplete: { en: "This payment couldn't be completed.", km: "ការបង់ប្រាក់នេះមិនអាចបញ្ចប់បានទេ។" },
  paymentReference: { en: "Payment reference:", km: "លេខយោងការបង់ប្រាក់៖" },

  // The QR itself
  qrAlt: { en: "KHQR code to pay {amount} US dollars", km: "កូដ KHQR សម្រាប់បង់ {amount} ដុល្លារអាមេរិក" },
  qrExpired: { en: "This QR has expired", km: "QR នេះផុតកំណត់ហើយ" },
  makeNewQr: { en: "Make a new QR", km: "បង្កើត QR ថ្មី" },
  scanWith: { en: "Scan with ABA Mobile, or other Mobile Banking App supporting KHQR", km: "ស្កេនជាមួយ ABA Mobile ឬកម្មវិធីធនាគារផ្សេងទៀតដែលគាំទ្រ KHQR" },
  bakong: { en: "Paid through Bakong, Cambodia's national payment system", km: "បង់តាមរយៈ បាគង ប្រព័ន្ធទូទាត់ជាតិកម្ពុជា" },
  waitingForPayment: { en: "Waiting for payment…", km: "កំពុងរង់ចាំការបង់ប្រាក់…" },
  qrValidFor: { en: "QR valid for {mm} minutes {ss} seconds", km: "QR នៅមានសុពលភាព {mm} នាទី {ss} វិនាទី" },
  noPaymentForQr: {
    en: "No payment came in for this QR. Make a new QR to pay. If you did pay it, your time is still added: it's checked again when you open your plan.",
    km: "មិនទាន់មានការបង់ប្រាក់សម្រាប់ QR នេះទេ។ សូមបង្កើត QR ថ្មីដើម្បីបង់។ បើអ្នកបានបង់រួចហើយ រយៈពេលនៅតែត្រូវបានបន្ថែម៖ វានឹងត្រូវពិនិត្យម្តងទៀតពេលអ្នកបើកផែនការរបស់អ្នក។",
  },
  alreadyPaid: { en: "Already paid? It will show here in a moment.", km: "បានបង់រួចហើយ? វានឹងបង្ហាញនៅទីនេះបន្តិចទៀត។" },
  downloadQr: { en: "Download QR", km: "ទាញយក QR" },
  payOnPhoneHint: {
    en: "Paying on this phone? Download the QR (or press and hold it to save it), then in your bank app choose Scan and pick it from your photos.",
    km: "បង់នៅលើទូរស័ព្ទនេះ? សូមទាញយក QR (ឬចុចឱ្យជាប់លើវាដើម្បីរក្សាទុក) រួចក្នុងកម្មវិធីធនាគារ ជ្រើសរើស «ស្កេន» ហើយជ្រើសវាពីរូបថតរបស់អ្នក។",
  },

  // Around the app
  yourPlan: { en: "Your plan", km: "ផែនការរបស់អ្នក" },
  trialEndsWithinDay: { en: "Your free trial ends within a day.", km: "ការសាកល្បងរបស់អ្នកនឹងបញ្ចប់ក្នុងរយៈពេលមិនដល់មួយថ្ងៃ។" },
  trialEndsIn: { en: "Your free trial ends in {days}.", km: "ការសាកល្បងរបស់អ្នកនឹងបញ្ចប់ក្នុងរយៈពេល {days}។" },
  planEndsWithinDay: { en: "Your plan ends within a day.", km: "ផែនការរបស់អ្នកនឹងផុតកំណត់ក្នុងរយៈពេលមិនដល់មួយថ្ងៃ។" },
  planEndsIn: { en: "Your plan ends in {days}.", km: "ផែនការរបស់អ្នកនឹងផុតកំណត់ក្នុងរយៈពេល {days}។" },
  keepChatsOpen: { en: "Choose a plan to keep your chats open.", km: "សូមជ្រើសរើសផែនការ ដើម្បីបន្តប្រើការសន្ទនា។" },
  seePlans: { en: "See plans", km: "មើលផែនការ" },
  view: { en: "View", km: "មើល" },
} as const;

/** Plan names by id (lib/billing.ts PLANS keeps the English one, which also goes into the AnajakPay remark). */
export const billingPlanNames: Record<PlanId, Entry> = {
  "1m": { en: "1 month", km: "1 ខែ" },
  "3m": { en: "3 months", km: "3 ខែ" },
  "6m": { en: "6 months", km: "6 ខែ" },
  "12m": { en: "12 months", km: "12 ខែ" },
  lifetime: { en: "Lifetime", km: "មួយជីវិត" },
};

/** The name of a plan, by id (unknown ids are shown as they are). */
export const planNameEntry = (id: string): Entry => (billingPlanNames as Record<string, Entry>)[id] ?? { en: id };
