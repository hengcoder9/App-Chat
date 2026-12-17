/** The Dashboard (app/dashboard, components/Dashboard.tsx). */
export const dashboard = {
  title: { en: "Dashboard", km: "ស្ថិតិ" },
  messages: { en: "Messages", km: "សារ" },
  /** <title> of /dashboard. */
  metaTitle: { en: "Dashboard · Chating", km: "ស្ថិតិ · Chating" },
  backToInbox: { en: "Back to inbox", km: "ត្រឡប់ទៅប្រអប់សារ" },

  // Filters
  period: { en: "Period", km: "រយៈពេល" },
  nDays: { en: "{count} days", km: "{count} ថ្ងៃ" },
  platform: { en: "Platform", km: "វេទិកា" },
  all: { en: "All", km: "ទាំងអស់" },
  member: { en: "Member", km: "សមាជិក" },
  everyone: { en: "Everyone", km: "គ្រប់គ្នា" },
  includeSamples: { en: "Include sample chats", km: "រួមបញ្ចូលការសន្ទនាគំរូ" },

  // Cards
  messagesPerDay: { en: "Messages per day", km: "សារក្នុងមួយថ្ងៃ" },
  messagesPerDaySub: { en: "Received and sent, last {days} days", km: "សារទទួល និងផ្ញើ ក្នុង {days} ថ្ងៃចុងក្រោយ" },
  busiestTimes: { en: "Busiest times", km: "ម៉ោងមមាញឹកបំផុត" },
  busiestTimesSub: { en: "All messages by weekday and hour (your time zone)", km: "សារទាំងអស់ តាមថ្ងៃ និងម៉ោង (តាមម៉ោងក្នុងតំបន់របស់អ្នក)" },
  mostActiveChats: { en: "Most active chats", km: "ការសន្ទនាសកម្មបំផុត" },
  mostActiveChatsSub: { en: "By messages in the last {days} days", km: "តាមចំនួនសារ ក្នុង {days} ថ្ងៃចុងក្រោយ" },
  noMessages: { en: "No messages in this period.", km: "មិនមានសារក្នុងរយៈពេលនេះទេ។" },

  // KPI tiles
  received: { en: "Received", km: "បានទទួល" },
  sent: { en: "Sent", km: "បានផ្ញើ" },
  activeChats: { en: "Active chats", km: "ការសន្ទនាសកម្ម" },
  medianReplyTime: { en: "Median reply time", km: "រយៈពេលឆ្លើយតបធម្មតា" },
  replyRate: { en: "Reply rate", km: "អត្រាឆ្លើយតប" },
  unreadNow: { en: "Unread now", km: "មិនទាន់អាន" },
  vsPrevious: { en: "vs previous {days} days", km: "ធៀបនឹង {days} ថ្ងៃមុន" },
  failedToSend: { en: "{count} failed to send", km: "ផ្ញើមិនបាន {count}" },
  was: { en: "was {value}", km: "មុននេះ {value}" },
  replyTimeHint: { en: "From a customer's message to your reply", km: "ពីសាររបស់អតិថិជន ដល់ការឆ្លើយតបរបស់អ្នក" },
  replyRateHint: { en: "Chats with a new message that got an answer", km: "ការសន្ទនាមានសារថ្មី ដែលបានឆ្លើយតប" },
  unreadHint: { en: "Across the chats in this view", km: "ក្នុងការសន្ទនាដែលបង្ហាញនៅទីនេះ" },
  newThisPeriod: { en: "new this period", km: "ថ្មីក្នុងរយៈពេលនេះ" },
  noChange: { en: "no change", km: "មិនប្រែប្រួល" },

  // Durations
  lessThanMin: { en: "< 1 min", km: "< 1 នាទី" },
  minutes: { en: "{n} min", km: "{n} នាទី" },
  hours: { en: "{n} h", km: "{n} ម៉ោង" },
  daysShort: { en: "{n} d", km: "{n} ថ្ងៃ" },

  // Messages per day chart
  legend: { en: "Legend", km: "សញ្ញាសម្គាល់" },
  showChart: { en: "Show chart", km: "បង្ហាញជាក្រាហ្វ" },
  showAsTable: { en: "Show as table", km: "បង្ហាញជាតារាង" },
  date: { en: "Date", km: "កាលបរិច្ឆេទ" },
  inOutHeader: { en: "{platform} in / out", km: "{platform} ទទួល / ផ្ញើ" },
  total: { en: "Total", km: "សរុប" },
  chartAria: { en: "Messages per day. {list}.", km: "សារក្នុងមួយថ្ងៃ។ {list}។" },
  dayAria: { en: "{date}: {count} messages", km: "{date}៖ សារ {count}" },
  inOutTooltip: { en: "{in} in · {out} out", km: "ទទួល {in} · ផ្ញើ {out}" },

  // Busiest times heatmap
  /** Short weekday labels for the heatmap rows (narrow column). */
  dayMonShort: { en: "Mon", km: "ច" },
  dayTueShort: { en: "Tue", km: "អ" },
  dayWedShort: { en: "Wed", km: "ព" },
  dayThuShort: { en: "Thu", km: "ព្រ" },
  dayFriShort: { en: "Fri", km: "សុ" },
  daySatShort: { en: "Sat", km: "ស" },
  daySunShort: { en: "Sun", km: "អា" },
  /** Weekday names in tooltips and the "Busiest" line. */
  dayMon: { en: "Mon", km: "ច័ន្ទ" },
  dayTue: { en: "Tue", km: "អង្គារ" },
  dayWed: { en: "Wed", km: "ពុធ" },
  dayThu: { en: "Thu", km: "ព្រហស្បតិ៍" },
  dayFri: { en: "Fri", km: "សុក្រ" },
  daySat: { en: "Sat", km: "សៅរ៍" },
  daySun: { en: "Sun", km: "អាទិត្យ" },
  nMessages: { en: "{count} messages", km: "សារ {count}" },
  colourScale: { en: "Colour scale", km: "កម្រិតពណ៌" },
  fewer: { en: "Fewer", km: "តិច" },
  more: { en: "More", km: "ច្រើន" },
  busiest: { en: "Busiest:", km: "មមាញឹកបំផុត៖" },

  // Most active chats
  chat: { en: "Chat", km: "ការសន្ទនា" },
  inCol: { en: "In", km: "ទទួល" },
  outCol: { en: "Out", km: "ផ្ញើ" },
  sample: { en: "sample", km: "គំរូ" },
} as const;
