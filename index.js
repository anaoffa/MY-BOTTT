const {
  Client,
  GatewayIntentBits,
  Partials,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  StringSelectMenuBuilder,
  UserSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
  ChannelType,
  PermissionFlagsBits,
  MessageFlags,
  AttachmentBuilder,
  EmbedBuilder
} = require('discord.js');
const fs = require('fs');
const path = require('path');
const {
  buildTranscriptHtml,
  registerSlashCommands,
  handleConfigSlashCommand
} = require('./utils');

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.DirectMessages,
    GatewayIntentBits.GuildPresences
  ],
  partials: [Partials.Channel, Partials.Message, Partials.User]
});

const claimLocks = new Set();
const TICKET_COOLDOWN_MS = 2 * 60 * 1000;
const MAX_AFK_SHORTCUTS = 3;

const parseIds = (val) =>
  (val || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

const CONFIG = {
  juniorRoles: parseIds(process.env.JUNIOR_STAFF_ROLES),
  seniorRoles: parseIds(process.env.SENIOR_STAFF_ROLES),
  highRoles: parseIds(process.env.HIGH_STAFF_ROLES),
  ticketCategoryId: process.env.TICKET_CATEGORY_ID || '',
  mediaChannelId: process.env.MEDIA_CHANNEL_ID || '',
  ratingsChannelId: (process.env.RATINGS_CHANNEL_ID || '').replace(/^"+|"+$/g, '').trim(),
  ticketLogChannelId: process.env.TICKET_LOG_CHANNEL_ID || '',
  configLogChannelId: process.env.CONFIG_LOG_CHANNEL_ID || '',
  topClaimsChannelId: process.env.TOP_CLAIMS_CHANNEL_ID || ''
};

const CATEGORIES = {
  tech: {
    key: 'tech',
    label: '1 - Technical Support | الدعم الفني',
    shortLabel: 'Technical Support',
    emoji: '🛠️',
    style: ButtonStyle.Secondary,
    body:
      `1 - Technical Support | الدعم الفني
` +
      `-# Report technical problems, bugs, or issues affecting your gameplay.
` +
      `-# للإبلاغ عن المشاكل التقنية والأخطاء التي تواجهك أثناء اللعب.`,
    mentionType: 'junior'
  },
  general: {
    key: 'general',
    label: '2 - General Questions | الاستفسارات العامة',
    shortLabel: 'General Questions',
    emoji: '💬',
    style: ButtonStyle.Secondary,
    body:
      `2 - General Questions | الاستفسارات العامة
` +
      `-# Need information? Ask us about the server, its features, or rules.
` +
      `-# للاستفسار عن السيرفر وأنظمته ومميزاته والقوانين الخاصة به.`,
    mentionType: 'junior'
  },
  store: {
    key: 'store',
    label: '3 - Store & Payments | المتجر والمدفوعات',
    shortLabel: 'Store & Payments',
    emoji: '🛒',
    style: ButtonStyle.Secondary,
    body:
      `3 - Store & Payments | المتجر والمدفوعات
` +
      `-# Get help with rank purchases, Coin transactions, and payment issues.
` +
      `-# للمساعدة في شراء الرتب والكوينز ومتابعة عمليات الدفع.`,
    mentionType: 'junior_and_senior'
  },
  reports: {
    key: 'reports',
    label: '4 - Player Reports | الشكاوى والبلاغات',
    shortLabel: 'Report Player',
    emoji: '🚨',
    style: ButtonStyle.Secondary,
    body:
      `4 - Player Reports | الشكاوى والبلاغات
` +
      `-# Report players who break the rules or engage in inappropriate behavior.
` +
      `-# لتقديم بلاغ ضد لاعب مخالف أو الإبلاغ عن تصرف غير مناسب.`,
    mentionType: 'junior'
  },
  management: {
    key: 'management',
    label: '5 - Management Contact | التواصل مع الإدارة',
    shortLabel: 'High Support',
    emoji: '👑',
    style: ButtonStyle.Secondary,
    body:
      `5 - Management Contact | التواصل مع الإدارة
` +
      `-# Contact the senior management team regarding important or private matters.
` +
      `-# للتواصل مع الإدارة العليا بخصوص الأمور المهمة أو الخاصة.`,
    mentionType: 'high'
  },
  media: {
    key: 'media',
    label: '6 - Media & Partnerships | التقديم على الميديا',
    shortLabel: 'Media Apply',
    emoji: '🎥',
    style: ButtonStyle.Secondary,
    body:
      `6 - Media & Partnerships | التقديم على الميديا
` +
      `-# Apply for Media ranks or discuss content creation partnerships with SoftMC.
` +
      `-# للتقديم على رتبة الميديا أو طلب التعاون وصناعة المحتوى مع SoftMC.`,
    mentionType: 'none'
  }
};

const DATA_FILE = path.join(__dirname, 'tickets_data.json');

function loadData() {
  const defaultButtons = {
    claim: { style: 'Primary', roleId: null },
    unclaim: { style: 'Secondary', roleId: null },
    call_staff: { style: 'Secondary', roleId: null },
    call_user: { style: 'Secondary', roleId: null },
    summon_user: { style: 'Secondary', roleId: null },
    transfer: { style: 'Secondary', roleId: null },
    close: { style: 'Danger', roleId: null },
    rename: { style: 'Secondary', roleId: null },
    menu: { style: 'Secondary', roleId: null }
  };

  if (!fs.existsSync(DATA_FILE)) {
    const initial = {
      tickets: {},
      claimStats: {},
      ratingStats: {},
      afkUsers: {},
      afkShortcuts: {},
      ticketCooldowns: {},
      ticketBlacklist: {},
      topBoardMessageId: null,
      buttons: defaultButtons
    };
    fs.writeFileSync(DATA_FILE, JSON.stringify(initial, null, 2));
    return initial;
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    parsed.tickets = parsed.tickets || {};
    parsed.claimStats = parsed.claimStats || {};
    parsed.ratingStats = parsed.ratingStats || {};
    parsed.afkUsers = parsed.afkUsers || {};
    parsed.afkShortcuts = parsed.afkShortcuts || {};
    parsed.ticketCooldowns = parsed.ticketCooldowns || {};
    parsed.ticketBlacklist = parsed.ticketBlacklist || {};
    parsed.topBoardMessageId = parsed.topBoardMessageId || null;
    parsed.buttons = Object.assign(defaultButtons, parsed.buttons || {});
    return parsed;
  } catch {
    return {
      tickets: {},
      claimStats: {},
      ratingStats: {},
      afkUsers: {},
      afkShortcuts: {},
      ticketCooldowns: {},
      ticketBlacklist: {},
      topBoardMessageId: null,
      buttons: defaultButtons
    };
  }
}

const BLACKLIST_MESSAGE =
  '🚫 نعتذر منك، لا يمكنك فتح تذاكر حالياً.\n' +
  'إذا كنت تعتقد أن هذا خطأ، تواصل مع الإدارة مباشرة.';

function isTicketBlacklisted(userId) {
  const data = loadData();
  return Boolean(data.ticketBlacklist && data.ticketBlacklist[userId]);
}

function saveData(data) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2));
}

function formatDuration(ms) {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  const parts = [];
  if (days > 0) parts.push(`${days} يوم`);
  if (hours > 0) parts.push(`${hours} ساعة`);
  if (minutes > 0) parts.push(`${minutes} دقيقة`);
  parts.push(`${seconds} ثانية`);

  return parts.join(' و ');
}

function formatFancyCounter(ms) {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  const pad = (n) => String(n).padStart(2, '0');
  const blocks = [];
  if (days > 0) blocks.push(`⸢ ${pad(days)} يوم ⸥`);
  blocks.push(`⸢ ${pad(hours)} ساعة ⸥`);
  blocks.push(`⸢ ${pad(minutes)} دقيقة ⸥`);
  blocks.push(`⸢ ${pad(seconds)} ثانية ⸥`);
  return blocks.join(' • ');
}

function buildAfkActivatedPayload(userId, reason, sinceMs) {
  const unixSec = Math.floor(sinceMs / 1000);
  const embed = new EmbedBuilder()
    .setColor(0xf1c40f)
    .setTitle('💤 ═══『 وضع الغياب • AFK 』═══ 💤')
    .setDescription(
      `✦ **العضو:** <@${userId}>
` +
      `✦ **السبب:** ${reason}
` +
      `✦ **بدأ منذ:** <t:${unixSec}:R> (<t:${unixSec}:t>)
` +
      `✦ **العداد:** ${formatFancyCounter(0)}`
    )
    .setFooter({ text: 'SoftMC AFK • سيتم إنهاء الوضع تلقائياً عند أول رسالة تكتبها' })
    .setTimestamp(sinceMs);

  return {
    content: `<@${userId}>`,
    embeds: [embed]
  };
}

function buildAfkWelcomeBackEmbed(userId, awayMs, missedContacts = []) {
  const counterText = formatFancyCounter(awayMs);

  const contactsSection =
    Array.isArray(missedContacts) && missedContacts.length > 0
      ? `

📩 **محاولات التواصل أثناء غيابك (${missedContacts.length}):**
` +
        missedContacts
          .slice(0, 10)
          .map((c) => {
            const timeTag = c.at ? `<t:${Math.floor(c.at / 1000)}:R>` : '';
            const linkPart = c.url ? ` — [الانتقال للرسالة](${c.url})` : '';
            return `• <@${c.senderId}> حاول التواصل معك ${timeTag}${linkPart}`;
          })
          .join('\n')
      : '\n\n✨ *لم يحاول أحد التواصل معك أثناء غيابك.*';

  return new EmbedBuilder()
    .setColor(0x2ecc71)
    .setTitle('⚡ ═══『 أهلاً بعودتك • AFK ENDED 』═══ ⚡')
    .setDescription(
      `✦ **العضو:** <@${userId}>
` +
      `✦ **مدة الغياب:** ${counterText}` +
      contactsSection
    )
    .setFooter({ text: 'SoftMC AFK • تم إنهاء وضع الغياب بنجاح' })
    .setTimestamp();
}

function mapStyle(styleName) {
  const map = {
    Primary: ButtonStyle.Primary,
    Secondary: ButtonStyle.Secondary,
    Success: ButtonStyle.Success,
    Danger: ButtonStyle.Danger
  };
  return map[styleName] || ButtonStyle.Secondary;
}

function hasAnyRole(member, roleIds) {
  if (!member || !member.roles) return false;
  return roleIds.some((id) => member.roles.cache.has(id));
}

function isJuniorStaff(member) {
  return hasAnyRole(member, CONFIG.juniorRoles);
}

function getDetectedSeniorRoleIds(guild) {
  const ids = new Set(CONFIG.seniorRoles);
  if (guild?.roles?.cache) {
    for (const role of guild.roles.cache.values()) {
      if (role.id === guild.id) continue;
      const rName = (role.name || '').toLowerCase();
      if (rName.includes('senior') || rName.includes('سنيور')) {
        ids.add(role.id);
      }
    }
  }
  return [...ids];
}

function isSeniorStaff(member) {
  if (!member) return false;
  const seniorIds = getDetectedSeniorRoleIds(member.guild);
  return hasAnyRole(member, seniorIds);
}

function isHighStaff(member) {
  return hasAnyRole(member, CONFIG.highRoles);
}

function isAnyStaff(member, ticket = null) {
  if (!member) return false;
  if (ticket && ticket.claimedBy && member.id === ticket.claimedBy) return true;

  if (isJuniorStaff(member) || isSeniorStaff(member) || isHighStaff(member)) {
    return true;
  }

  const perms = member.permissions;
  if (
    perms?.has(PermissionFlagsBits.Administrator) ||
    perms?.has(PermissionFlagsBits.ManageChannels) ||
    perms?.has(PermissionFlagsBits.ManageMessages) ||
    perms?.has(PermissionFlagsBits.ModerateMembers) ||
    perms?.has(PermissionFlagsBits.KickMembers) ||
    perms?.has(PermissionFlagsBits.BanMembers) ||
    perms?.has(PermissionFlagsBits.ManageRoles)
  ) {
    return true;
  }

  const staffKeywords = [
    'admin', 'staff', 'mod', 'moderator', 'support', 'management', 'manager',
    'owner', 'helper', 'trial', 'ادارة', 'إدارة', 'اداري', 'إداري', 'مشرف', 'دعم', 'مساعد'
  ];

  return Boolean(
    member.roles?.cache?.some((r) => {
      if (r.id === member.guild?.id) return false;
      const roleName = (r.name || '').toLowerCase();
      return staffKeywords.some((kw) => roleName.includes(kw));
    })
  );
}

const MANAGEMENT_ROLE_KEYWORDS = [
  'admin', 'administrator', 'management', 'manager', 'owner', 'founder',
  'ادارة', 'إدارة', 'الادارة', 'الإدارة', 'اداري', 'إداري', 'مدير', 'اونر', 'أونر'
];

// "إدارة" للنقل: رولات HIGH من الإعدادات + أي رول اسمه سنيور + أي رول اسمه من كلمات الإدارة + صلاحية Administrator
function isManagementStaff(member) {
  if (!member) return false;
  if (member.permissions?.has(PermissionFlagsBits.Administrator)) return true;
  if (isHighStaff(member) || isSeniorStaff(member)) return true;
  return Boolean(
    member.roles?.cache?.some((r) => {
      if (r.id === member.guild?.id) return false;
      const roleName = (r.name || '').toLowerCase();
      return MANAGEMENT_ROLE_KEYWORDS.some((kw) => roleName.includes(kw));
    })
  );
}

function getStaffRoleIdsForCategory(guild, catKey) {
  if (catKey === 'management') {
    return [...new Set([...CONFIG.highRoles, ...getDetectedSeniorRoleIds(guild)])];
  }
  return [...new Set([...CONFIG.juniorRoles, ...CONFIG.seniorRoles, ...CONFIG.highRoles])];
}

async function refreshTicketMessageButtons(channel, data, ticket) {
  try {
    const first = (await channel.messages.fetch({ after: '0', limit: 1 })).first();
    if (first && first.author?.id === channel.client.user.id && first.editable && first.components?.length) {
      await first.edit({ components: buildTicketActionRows(data.buttons, ticket.claimedBy) });
    }
  } catch (e) {
    console.error('Ticket buttons refresh error:', e);
  }
}

function getCategoryMentions(categoryKey) {
  const cat = CATEGORIES[categoryKey];
  if (!cat) return '';
  if (cat.mentionType === 'junior') {
    return CONFIG.juniorRoles.map((id) => `<@&${id}>`).join(' ');
  }
  if (cat.mentionType === 'junior_and_senior') {
    const all = [...new Set([...CONFIG.juniorRoles, ...CONFIG.seniorRoles])];
    return all.map((id) => `<@&${id}>`).join(' ');
  }
  if (cat.mentionType === 'high') {
    return CONFIG.highRoles.map((id) => `<@&${id}>`).join(' ');
  }
  return '';
}

function shouldOpenTicketModal(catKey) {
  return catKey !== 'media' && catKey !== 'store';
}

function buildTicketReasonModal(catKey) {
  const isGeneral = catKey === 'general';
  const modalTitle = isGeneral ? 'استفسار جديد | General Question' : 'فتح تذكرة | Ticket Details';
  const inputLabel = isGeneral ? 'يرجى كتابة سؤالك / استفسارك' : 'يرجى كتابة سبب المشكلة أو البلاغ';
  const placeholder = isGeneral
    ? 'اكتب سؤالك أو استفسارك هنا بوضوح...'
    : 'اكتب سبب المشكلة أو تفاصيل البلاغ هنا بوضوح...';

  const modal = new ModalBuilder()
    .setCustomId(`ticket_reason_modal_${catKey}`)
    .setTitle(modalTitle);

  const input = new TextInputBuilder()
    .setCustomId('ticket_reason_input')
    .setLabel(inputLabel)
    .setPlaceholder(placeholder)
    .setStyle(TextInputStyle.Paragraph)
    .setMinLength(2)
    .setMaxLength(1000)
    .setRequired(true);

  modal.addComponents(new ActionRowBuilder().addComponents(input));
  return modal;
}

async function createTicketChannelForInteraction({
  guild,
  member,
  clientInstance,
  catKey,
  category,
  submittedReason = null
}) {
  const data = loadData();
  data.ticketCooldowns = data.ticketCooldowns || {};
  data.ticketCooldowns[member.id] = Date.now();

  const permissionOverwrites = [
    {
      id: guild.id,
      deny: [PermissionFlagsBits.ViewChannel]
    },
    {
      id: member.id,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.ReadMessageHistory,
        PermissionFlagsBits.AttachFiles
      ]
    },
    {
      id: clientInstance.user.id,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.ManageChannels,
        PermissionFlagsBits.ManageMessages,
        PermissionFlagsBits.ReadMessageHistory
      ]
    }
  ];

  if (catKey === 'management') {
    const seniorRoleIds = getDetectedSeniorRoleIds(guild);
    const allowedManagementRoles = [...new Set([...CONFIG.highRoles, ...seniorRoleIds])];

    for (const roleId of allowedManagementRoles) {
      if (guild.roles.cache.has(roleId)) {
        permissionOverwrites.push({
          id: roleId,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ReadMessageHistory,
            PermissionFlagsBits.AttachFiles
          ]
        });
      }
    }

    await guild.members.fetch().catch(() => null);
    for (const guildMember of guild.members.cache.values()) {
      if (
        guildMember.id !== member.id &&
        !guildMember.user.bot &&
        guildMember.permissions?.has(PermissionFlagsBits.Administrator)
      ) {
        permissionOverwrites.push({
          id: guildMember.id,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ReadMessageHistory,
            PermissionFlagsBits.AttachFiles
          ]
        });
      }
    }
  } else {
    const staffToAllow = [...new Set([...CONFIG.juniorRoles, ...CONFIG.seniorRoles, ...CONFIG.highRoles])];
    for (const roleId of staffToAllow) {
      if (guild.roles.cache.has(roleId)) {
        permissionOverwrites.push({
          id: roleId,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ReadMessageHistory,
            PermissionFlagsBits.AttachFiles
          ]
        });
      }
    }
  }

  const safeName = `${catKey}-${member.user.username}`
    .toLowerCase()
    .replace(/[^a-z0-9-_]/g, '')
    .slice(0, 90) || `ticket-${Date.now().toString().slice(-5)}`;

  const targetParent =
    catKey === 'media' && CONFIG.mediaChannelId
      ? CONFIG.mediaChannelId
      : CONFIG.ticketCategoryId || null;

  const channel = await guild.channels.create({
    name: safeName,
    type: ChannelType.GuildText,
    parent:
      targetParent && guild.channels.cache.get(targetParent)?.type === ChannelType.GuildCategory
        ? targetParent
        : CONFIG.ticketCategoryId || null,
    permissionOverwrites
  });

  data.tickets[channel.id] = {
    ownerId: member.id,
    categoryKey: catKey,
    reason: submittedReason || null,
    claimedBy: null,
    claimedHistory: [],
    createdAt: new Date().toISOString()
  };
  saveData(data);

  const mentions = getCategoryMentions(catKey);
  const reasonLine = submittedReason
    ? `

**${catKey === 'general' ? 'السؤال / الاستفسار' : 'السبب'}:** ${submittedReason}`
    : '';

  const embedDescription =
    `أهلاً بك <@${member.id}> في تذكرتك!

` +
    `${category.body}` +
    `${reasonLine}` +
    `${mentions ? `

${mentions}` : ''}`;

  const ticketEmbed = new EmbedBuilder()
    .setColor(0xf1c40f)
    .setTitle(category.label)
    .setDescription(embedDescription);

  await channel.send({
    content: mentions || undefined,
    embeds: [ticketEmbed],
    components: buildTicketActionRows(data.buttons, null)
  });

  return channel;
}

function buildTopClaimsPayload(data) {
  const entries = Object.entries(data.claimStats || {})
    .filter(([, count]) => Number(count) > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5);

  const medals = ['🥇', '🥈', '🥉', '4️⃣', '5️⃣'];
  const lines = entries.length
    ? entries.map(([uid, count], i) => `${medals[i]} <@${uid}> — **${count}** تكت`).join('\n')
    : 'لا يوجد إداريون مستلمون للتذاكر حتى الآن.';

  const embed = new EmbedBuilder()
    .setTitle('🏆 توب 5 أكثر الإداريين استلاماً للتذاكر | SoftMC')
    .setDescription(lines)
    .setColor(0xf1c40f)
    .setFooter({ text: 'آخر تحديث' })
    .setTimestamp();

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('refresh_top_claims')
      .setLabel('إعادة تحميل')
      .setEmoji('🔄')
      .setStyle(ButtonStyle.Secondary)
  );

  return { embeds: [embed], components: [row] };
}

async function updateTopClaimsBoard() {
  if (!CONFIG.topClaimsChannelId) return;
  const data = loadData();

  const channel = await client.channels.fetch(CONFIG.topClaimsChannelId).catch(() => null);
  if (!channel) return;

  const payload = buildTopClaimsPayload(data);

  if (data.topBoardMessageId) {
    const existingMsg = await channel.messages.fetch(data.topBoardMessageId).catch(() => null);
    if (existingMsg) {
      await existingMsg.edit(payload).catch(() => null);
      return;
    }
  }

  const sent = await channel.send(payload).catch(() => null);
  if (sent) {
    data.topBoardMessageId = sent.id;
    saveData(data);
  }
}

function buildCategoryMessages() {
  return Object.values(CATEGORIES).map((cat) => {
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`open_ticket_${cat.key}`)
        .setLabel(cat.shortLabel)
        .setEmoji(cat.emoji)
        .setStyle(cat.style)
    );

    return {
      content: cat.body,
      components: [row]
    };
  });
}

function buildTicketActionRows(buttonSettings, claimedBy = null) {
  const claimCfg = buttonSettings.claim || { style: 'Primary' };
  const unclaimCfg = buttonSettings.unclaim || { style: 'Secondary' };
  const callStaffCfg = buttonSettings.call_staff || { style: 'Secondary' };
  const callUserCfg = buttonSettings.call_user || { style: 'Secondary' };
  const menuCfg = buttonSettings.menu || { style: 'Secondary' };
  const closeOutCfg = buttonSettings.close || { style: 'Danger' };

  const row1 = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('tkt_claim')
      .setLabel(claimedBy ? 'مستلمة' : 'استلام')
      .setStyle(mapStyle(claimCfg.style))
      .setDisabled(Boolean(claimedBy)),
    new ButtonBuilder()
      .setCustomId('tkt_unclaim')
      .setLabel('إلغاء الاستلام')
      .setStyle(mapStyle(unclaimCfg.style))
      .setDisabled(!claimedBy),
    new ButtonBuilder()
      .setCustomId('tkt_call_staff')
      .setLabel('طلب إدارة')
      .setStyle(mapStyle(callStaffCfg.style)),
    new ButtonBuilder()
      .setCustomId('tkt_call_user')
      .setLabel('طلب عضو')
      .setStyle(mapStyle(callUserCfg.style)),
    new ButtonBuilder()
      .setCustomId('tkt_close')
      .setLabel('إغلاق')
      .setEmoji('🔒')
      .setStyle(mapStyle(closeOutCfg.style))
  );

  const row2 = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('tkt_menu')
      .setLabel('أخرى')
      .setEmoji('⚙️')
      .setStyle(mapStyle(menuCfg.style))
  );

  return [row1, row2];
}

// قائمة "أخرى": الأزرار المنقولة (نفس الـ customId ونفس الصلاحيات بالظبط)
function buildTicketMoreMenuPayload(buttonSettings) {
  const summonUserCfg = buttonSettings.summon_user || { style: 'Secondary' };
  const transferCfg = buttonSettings.transfer || { style: 'Secondary' };
  const renameCfg = buttonSettings.rename || { style: 'Secondary' };

  const embed = new EmbedBuilder()
    .setColor(0x7b2cbf)
    .setTitle('⚙️ ┃ أخرى')
    .setDescription(
      [
        '🟣⚫🟣⚫🟣⚫🟣⚫🟣⚫🟣⚫',
        '',
        '📣 **استدعاء عضو**  ⚫  🔀 **نقل التذكرة**',
        '✏️ **تغيير الاسم**',
        '',
        '🟣⚫🟣⚫🟣⚫🟣⚫🟣⚫🟣⚫'
      ].join('\n')
    )
    .setFooter({ text: 'خيارات التذكرة' });

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('tkt_summon_user')
      .setLabel('استدعاء عضو')
      .setEmoji('📣')
      .setStyle(mapStyle(summonUserCfg.style)),
    new ButtonBuilder()
      .setCustomId('tkt_transfer')
      .setLabel('نقل التذكرة')
      .setEmoji('🔀')
      .setStyle(mapStyle(transferCfg.style)),
    new ButtonBuilder()
      .setCustomId('tkt_rename')
      .setLabel('Rename')
      .setEmoji('✏️')
      .setStyle(mapStyle(renameCfg.style))
  );

  return { embeds: [embed], components: [row], flags: MessageFlags.Ephemeral };
}

const STATUS_ROTATION_MS = 18 * 1000; // كل 18 ثانية
const STATUS_MESSAGES = [
  'أفضل بوت تكتات',
  'صلي على النبي ﷺ',
  'مركز دعم SoftMC جاهز لخدمتك',
  'استلام التذاكر أسرع وأسهل',
  'وضع AFK والاختصارات شغال 24/7',
  'تقييمات الإدارة وسجل التذاكر تلقائي',
  'نخدمك بأعلى سرعة ودقة',
  'تذكرة واحدة تكفي لحل مشكلتك',
  'فريق SoftMC في خدمتك دائماً',
  'نظام تذاكر متكامل وموثوق',
  '🇪🇬',
  '𝒎𝒚 𝒅𝒆𝒗:  𝒋𝒖𝒔𝒕 𝒔𝒆𝒊𝒇🇪🇬🔱',
  'I\'m deigned by ABAS👾🇮🇶',
  '🇪🇬بوت مصري متكامل🇮🇶'
];

let statusIntervalId = null;

function startStatusRotation(clientInstance) {
  if (statusIntervalId) clearInterval(statusIntervalId);

  const applyRandomStatus = () => {
    if (!clientInstance?.user) return;
    const picked = STATUS_MESSAGES[Math.floor(Math.random() * STATUS_MESSAGES.length)];
    clientInstance.user.setPresence({
      activities: [
        {
          name: picked,
          type: 4 // Custom status
        }
      ],
      status: 'online'
    });
  };

  applyRandomStatus();
  statusIntervalId = setInterval(applyRandomStatus, STATUS_ROTATION_MS);
}

client.once('ready', async () => {
  console.log(`Logged in as ${client.user.tag}`);
  startStatusRotation(client);
  await registerSlashCommands(client);
  await updateTopClaimsBoard();
});

client.on('messageCreate', async (message) => {
  if (!message.guild || message.author.bot) return;

  const data = loadData();
  data.afkUsers = data.afkUsers || {};
  data.afkShortcuts = data.afkShortcuts || {};
  let dataChanged = false;

  const currentAfkEntry = data.afkUsers[message.author.id];
  const trimmedContent = (message.content || '').trim();
  const normalizedContent = trimmedContent.toLowerCase();

  if (currentAfkEntry) {
    const elapsedSinceSet = Date.now() - currentAfkEntry.since;
    if (elapsedSinceSet > 1500) {
      const missedContacts = Array.isArray(currentAfkEntry.missedContacts)
        ? currentAfkEntry.missedContacts
        : [];
      delete data.afkUsers[message.author.id];
      dataChanged = true;

      const welcomeEmbed = buildAfkWelcomeBackEmbed(message.author.id, elapsedSinceSet, missedContacts);
      const uniqueSendersMentions = [...new Set(missedContacts.map((c) => `<@${c.senderId}>`))].join(' ');

      await message.reply({
        content: uniqueSendersMentions ? `<@${message.author.id}> ${uniqueSendersMentions}` : `<@${message.author.id}>`,
        embeds: [welcomeEmbed]
      }).catch(() => null);
    }
  } else if (normalizedContent) {
    const userShortcuts = Array.isArray(data.afkShortcuts[message.author.id])
      ? data.afkShortcuts[message.author.id]
      : [];

    const matchedShortcut = userShortcuts.find(
      (item) => item && String(item.word || '').toLowerCase() === normalizedContent
    );

    if (matchedShortcut) {
      const now = Date.now();
      const reason = matchedShortcut.reason || 'غير محدد';
      data.afkUsers[message.author.id] = {
        since: now,
        reason,
        missedContacts: []
      };
      dataChanged = true;

      await message.reply(buildAfkActivatedPayload(message.author.id, reason, now)).catch(() => null);
    }
  }

  const targetAfkUserIds = new Set();
  if (message.mentions?.users?.size) {
    for (const u of message.mentions.users.values()) {
      if (!u.bot && u.id !== message.author.id) {
        targetAfkUserIds.add(u.id);
      }
    }
  }

  if (message.reference?.messageId) {
    const repliedMsg = await message.channel.messages.fetch(message.reference.messageId).catch(() => null);
    if (repliedMsg?.author && !repliedMsg.author.bot && repliedMsg.author.id !== message.author.id) {
      targetAfkUserIds.add(repliedMsg.author.id);
    }
  }

  for (const afkUserId of targetAfkUserIds) {
    const targetEntry = data.afkUsers[afkUserId];
    if (!targetEntry) continue;

    targetEntry.missedContacts = Array.isArray(targetEntry.missedContacts)
      ? targetEntry.missedContacts
      : [];

    targetEntry.missedContacts.push({
      senderId: message.author.id,
      url: message.url,
      at: Date.now()
    });
    dataChanged = true;

    const awayCounter = formatFancyCounter(Date.now() - targetEntry.since);
    const awayReason = targetEntry.reason || 'غير محدد';

    const statusEmbed = new EmbedBuilder()
      .setColor(0xf39c12)
      .setTitle('💤 ═══『 العضو في وضع AFK 』═══ 💤')
      .setDescription(
        `✦ **العضو:** <@${afkUserId}>
` +
        `✦ **السبب:** ${awayReason}
` +
        `✦ **مدة الغياب:** ${awayCounter}`
      )
      .setFooter({ text: 'سيتم إشعاره بمحاولة تواصلك فور عودته' });

    await message.reply({
      embeds: [statusEmbed]
    }).catch(() => null);
  }

  if (dataChanged) {
    saveData(data);
  }
});

client.on('interactionCreate', async (interaction) => {
  try {
    if (interaction.isChatInputCommand()) {
      if (interaction.commandName === 'afk') {
        const reason = (interaction.options.getString('reason') || '').trim() || 'غير محدد';
        const now = Date.now();
        const data = loadData();
        data.afkUsers = data.afkUsers || {};
        data.afkUsers[interaction.user.id] = {
          since: now,
          reason,
          missedContacts: []
        };
        saveData(data);

        return interaction.reply(buildAfkActivatedPayload(interaction.user.id, reason, now));
      }

      if (interaction.commandName === 'editafk') {
        const action = interaction.options.getString('action');
        const rawWord = (interaction.options.getString('word') || '').trim();
        const rawReason = (interaction.options.getString('reason') || '').trim();

        const data = loadData();
        data.afkShortcuts = data.afkShortcuts || {};
        const currentList = Array.isArray(data.afkShortcuts[interaction.user.id])
          ? [...data.afkShortcuts[interaction.user.id]]
          : [];

        if (action === 'list') {
          if (currentList.length === 0) {
            return interaction.reply({
              content: `ℹ️ ليس لديك أي اختصارات AFK مسجلة حالياً (الحد الأقصى: **${MAX_AFK_SHORTCUTS}** اختصارات).`,
              flags: MessageFlags.Ephemeral
            });
          }

          const formattedList = currentList
            .map((item, idx) => `${idx + 1}. الكلمة: **${item.word}** — السبب: **${item.reason || 'غير محدد'}**`)
            .join('\n');

          return interaction.reply({
            content: `📋 **اختصارات AFK الخاصة بك (${currentList.length}/${MAX_AFK_SHORTCUTS}):**
${formattedList}`,
            flags: MessageFlags.Ephemeral
          });
        }

        if (!rawWord) {
          return interaction.reply({
            content: '❌ يرجى كتابة الكلمة أو الجملة في خيار `word` (مثال: `بروح`).',
            flags: MessageFlags.Ephemeral
          });
        }

        const lowerWord = rawWord.toLowerCase();
        const existingIndex = currentList.findIndex(
          (item) => String(item.word || '').toLowerCase() === lowerWord
        );

        if (action === 'remove') {
          if (existingIndex === -1) {
            return interaction.reply({
              content: `❌ الاختصار **"${rawWord}"** غير موجود ضمن اختصاراتك.`,
              flags: MessageFlags.Ephemeral
            });
          }

          currentList.splice(existingIndex, 1);
          if (currentList.length > 0) {
            data.afkShortcuts[interaction.user.id] = currentList;
          } else {
            delete data.afkShortcuts[interaction.user.id];
          }
          saveData(data);

          return interaction.reply({
            content: `🗑️ تم حذف الاختصار **"${rawWord}"** بنجاح (${currentList.length}/${MAX_AFK_SHORTCUTS}).`,
            flags: MessageFlags.Ephemeral
          });
        }

        const reasonToSave = rawReason || (existingIndex !== -1 ? currentList[existingIndex].reason : 'غير محدد');

        if (existingIndex !== -1) {
          currentList[existingIndex] = {
            word: rawWord,
            reason: reasonToSave
          };
        } else {
          if (currentList.length >= MAX_AFK_SHORTCUTS) {
            return interaction.reply({
              content: `⚠️ وصلت للحد الأقصى وهو **${MAX_AFK_SHORTCUTS} اختصارات** فقط. احذف اختصاراً أولاً عبر \`/editafk action:حذف\`.`,
              flags: MessageFlags.Ephemeral
            });
          }
          currentList.push({
            word: rawWord,
            reason: reasonToSave
          });
        }

        data.afkShortcuts[interaction.user.id] = currentList;
        saveData(data);

        return interaction.reply({
          content:
            `✅ تم حفظ الاختصار **"${rawWord}"** (السبب: **${reasonToSave}**).
` +
            `عند كتابة **"${rawWord}"** في الشات بدون سلاش سيتم تفعيل وضع **AFK** تلقائياً (${currentList.length}/${MAX_AFK_SHORTCUTS}).`,
          flags: MessageFlags.Ephemeral
        });
      }

      if (interaction.commandName === 'ticket-blacklist') {
        if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
          return interaction.reply({
            content: '❌ هذا الأمر متاح فقط لأصحاب صلاحية **Administrator**.',
            flags: MessageFlags.Ephemeral
          });
        }

        const blAction = interaction.options.getString('action');
        const blUser = interaction.options.getUser('user');
        const blReason = (interaction.options.getString('reason') || '').trim();
        const blData = loadData();
        blData.ticketBlacklist = blData.ticketBlacklist || {};

        if (blAction === 'list') {
          const entries = Object.entries(blData.ticketBlacklist);
          if (!entries.length) {
            return interaction.reply({ content: '✅ البلاك ليست فاضية.', flags: MessageFlags.Ephemeral });
          }
          const lines = entries.slice(0, 40).map(([id, info]) =>
            `• <@${id}> (${id})${info.reason ? ` - ${info.reason}` : ''}`
          );
          const more = entries.length > 40 ? `\n... و${entries.length - 40} آخرين` : '';
          return interaction.reply({
            content: `🚫 **البلاك ليست (${entries.length}):**\n${lines.join('\n')}${more}`,
            allowedMentions: { parse: [] },
            flags: MessageFlags.Ephemeral
          });
        }

        if (!blUser) {
          return interaction.reply({ content: '❌ لازم تحدد العضو.', flags: MessageFlags.Ephemeral });
        }

        if (blAction === 'add') {
          if (blUser.bot) {
            return interaction.reply({ content: '❌ مينفعش تضيف بوت.', flags: MessageFlags.Ephemeral });
          }
          blData.ticketBlacklist[blUser.id] = {
            reason: blReason || null,
            addedBy: interaction.user.id,
            addedAt: Date.now()
          };
          saveData(blData);
          return interaction.reply({
            content: `🚫 تمت إضافة <@${blUser.id}> للبلاك ليست. مش هيقدر يفتح تذاكر وهيوصله رسالة اعتذار كل مرة يحاول.`,
            allowedMentions: { parse: [] },
            flags: MessageFlags.Ephemeral
          });
        }

        if (blAction === 'remove') {
          const existed = Boolean(blData.ticketBlacklist[blUser.id]);
          delete blData.ticketBlacklist[blUser.id];
          saveData(blData);
          return interaction.reply({
            content: existed
              ? `✅ تمت إزالة <@${blUser.id}> من البلاك ليست.`
              : `ℹ️ <@${blUser.id}> مش موجود في البلاك ليست.`,
            allowedMentions: { parse: [] },
            flags: MessageFlags.Ephemeral
          });
        }
      }

      if (interaction.commandName === 'toprole') {
        const extraOwners = [...parseIds(process.env.BOT_OWNER_IDS), '1205502809722585090'];
        const isServerOwner = interaction.guild && interaction.guild.ownerId === interaction.user.id;
        if (!isServerOwner && !extraOwners.includes(interaction.user.id)) {
          return interaction.reply({
            content: '❌ هذا الأمر لصاحب السيرفر فقط.',
            flags: MessageFlags.Ephemeral
          });
        }
        try {
          const guild = interaction.guild;
          const me = guild.members.me || (await guild.members.fetchMe());
          if (!me.permissions.has(PermissionFlagsBits.ManageRoles)) {
            return interaction.reply({
              content: '❌ البوت مش معاه صلاحية **Manage Roles**.',
              flags: MessageFlags.Ephemeral
            });
          }
          await guild.roles.fetch();
          const botTop = me.roles.highest.position;
          const candidates = guild.roles.cache
            .filter((r) => r.id !== guild.id && !r.managed && r.position < botTop)
            .sort((a, b) => b.position - a.position);
          const target = candidates.first();
          if (!target) {
            return interaction.reply({
              content: '❌ مفيش رول أقل من رول البوت يقدر يديهولك. ارفع رول البوت في ترتيب الرولز.',
              flags: MessageFlags.Ephemeral
            });
          }
          const member = await guild.members.fetch(interaction.user.id);
          if (member.roles.cache.has(target.id)) {
            return interaction.reply({
              content: `ℹ️ معاك الرول ده بالفعل: **${target.name}**.`,
              flags: MessageFlags.Ephemeral
            });
          }
          await member.roles.add(target, `toprole by ${interaction.user.tag}`);
          return interaction.reply({
            content: `✅ تم إعطاؤك أعلى رول يقدر البوت يديهولك: **${target.name}**.`,
            flags: MessageFlags.Ephemeral
          });
        } catch (err) {
          console.error('toprole error:', err);
          return interaction.reply({
            content: '❌ معرفتش أديك الرول. اتأكد إن رول البوت أعلى رول في السيرفر وعنده Manage Roles.',
            flags: MessageFlags.Ephemeral
          }).catch(() => null);
        }
      }

      if (interaction.commandName === 'applyt') {
        if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
          return interaction.reply({
            content: '❌ هذا الأمر متاح فقط لأصحاب صلاحية **Administrator**.',
            flags: MessageFlags.Ephemeral
          });
        }

        await interaction.channel.send({
          content: '# SoftMC | Support Center'
        });

        const categoryMsgs = buildCategoryMessages();
        for (const msg of categoryMsgs) {
          await interaction.channel.send(msg);
        }

        return interaction.reply({
          content: '✅ تم إرسال لوحة **SoftMC | Support Center** بالشكل الأصلي (كل قسم رسالة نصية ومعاه الزرار بتاعه).',
          flags: MessageFlags.Ephemeral
        });
      }

      await handleConfigSlashCommand(interaction, {
        loadData,
        saveData,
        config: CONFIG,
        updateTopClaimsBoard
      });
      return;
    }

    if (interaction.isButton()) {
      const id = interaction.customId;

      if (id === 'refresh_top_claims') {
        const data = loadData();
        const payload = buildTopClaimsPayload(data);
        return interaction.update(payload);
      }

      if (id.startsWith('open_ticket_')) {
        const catKey = id.replace('open_ticket_', '');
        const category = CATEGORIES[catKey];
        if (!category) return;

        if (isTicketBlacklisted(interaction.user.id)) {
          return interaction.reply({
            content: BLACKLIST_MESSAGE,
            flags: MessageFlags.Ephemeral
          });
        }

        const preData = loadData();
        preData.ticketCooldowns = preData.ticketCooldowns || {};
        const lastOpenedAt = preData.ticketCooldowns[interaction.user.id] || 0;
        const remainingMs = TICKET_COOLDOWN_MS - (Date.now() - lastOpenedAt);

        if (remainingMs > 0) {
          return interaction.reply({
            content: `⏳ لقد فتحت تذكرة مؤخراً. يمكنك فتح تذكرة جديدة في أي قسم بعد **${formatDuration(remainingMs)}**.`,
            flags: MessageFlags.Ephemeral
          });
        }

        if (shouldOpenTicketModal(catKey)) {
          return interaction.showModal(buildTicketReasonModal(catKey));
        }

        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        const channel = await createTicketChannelForInteraction({
          guild: interaction.guild,
          member: interaction.member,
          clientInstance: client,
          catKey,
          category,
          submittedReason: null
        });

        return interaction.editReply({
          content: `✅ تم فتح تذكرتك بنجاح: <#${channel.id}>`
        });
      }

      if (id.startsWith('tkt_')) {
        const data = loadData();
        const ticket = data.tickets[interaction.channel.id];
        if (!ticket) {
          return interaction.reply({
            content: '❌ هذه الروم ليست مسجلة كتذكرة نشطة.',
            flags: MessageFlags.Ephemeral
          });
        }

        const member = interaction.member;
        const isOwner = interaction.user.id === ticket.ownerId;
        const isClaimer = ticket.claimedBy === interaction.user.id;
        const staffMember = isAnyStaff(member, ticket) && !isOwner;

        const btnKey = id.replace('tkt_', '');
        const btnCfg = data.buttons[btnKey];
        if (btnCfg?.roleId && !member.roles.cache.has(btnCfg.roleId) && !member.permissions.has(PermissionFlagsBits.Administrator)) {
          return interaction.reply({
            content: '❌ ليس لديك الرول المحدد لاستخدام هذا الزر.',
            flags: MessageFlags.Ephemeral
          });
        }

        if (id === 'tkt_claim') {
          if (!staffMember) {
            return interaction.reply({
              content: '❌ هذا الزر مخصص للإدارة فقط ولا يمكن لصاحب التذكرة استخدامه.',
              flags: MessageFlags.Ephemeral
            });
          }

          const lockKey = interaction.channel.id;
          if (claimLocks.has(lockKey)) {
            return interaction.reply({
              content: '⏳ جاري معالجة استلام التذكرة بواسطة شخص آخر الآن...',
              flags: MessageFlags.Ephemeral
            });
          }

          claimLocks.add(lockKey);
          try {
            const freshData = loadData();
            const freshTicket = freshData.tickets[interaction.channel.id];
            if (!freshTicket) {
              return interaction.reply({
                content: '❌ التذكرة غير متاحة.',
                flags: MessageFlags.Ephemeral
              });
            }

            if (freshTicket.claimedBy) {
              return interaction.reply({
                content: `❌ التذكرة مستلمة بالفعل بواسطة <@${freshTicket.claimedBy}> ولا يمكن لأحد آخر استلامها.`,
                flags: MessageFlags.Ephemeral
              });
            }

            freshTicket.claimedHistory = freshTicket.claimedHistory || [];
            const previousClaimers = freshTicket.claimedHistory.filter((uid) => uid !== interaction.user.id);
            const alreadyClaimedBySameUser = freshTicket.claimedHistory.includes(interaction.user.id);

            freshTicket.claimedBy = interaction.user.id;

            if (!alreadyClaimedBySameUser) {
              freshTicket.claimedHistory.push(interaction.user.id);
              freshData.claimStats[interaction.user.id] = (freshData.claimStats[interaction.user.id] || 0) + 1;
            }

            saveData(freshData);
            await updateTopClaimsBoard();

            if (interaction.message && interaction.message.editable) {
              await interaction.message.edit({
                components: buildTicketActionRows(freshData.buttons, freshTicket.claimedBy)
              }).catch(() => null);
            }

            const userTotal = freshData.claimStats[interaction.user.id] || 0;
            let replyMsg = `✅ تم استلام التذكرة بواسطة <@${interaction.user.id}> (إجمالي استلاماته: **${userTotal}**).`;

            if (alreadyClaimedBySameUser) {
              replyMsg = `✅ تم استلام التذكرة بواسطة <@${interaction.user.id}> (تم احتساب التكت لك مسبقاً في أول استلام — رصيدك: **${userTotal}**).`;
            } else if (previousClaimers.length > 0) {
              const prevMentions = previousClaimers.map((uid) => `<@${uid}>`).join('، ');
              replyMsg += `
ℹ️ ملحوظة: تم احتساب التكت أيضاً للإداري السابق (${prevMentions}).`;
            }

            return interaction.reply({ content: replyMsg });
          } finally {
            claimLocks.delete(lockKey);
          }
        }

        if (id === 'tkt_unclaim') {
          if (!staffMember && !isClaimer) {
            return interaction.reply({
              content: '❌ هذا الزر مخصص للإدارة فقط.',
              flags: MessageFlags.Ephemeral
            });
          }

          ticket.claimedBy = null;
          saveData(data);

          if (interaction.message && interaction.message.editable) {
            await interaction.message.edit({
              components: buildTicketActionRows(data.buttons, null)
            }).catch(() => null);
          }

          return interaction.reply({
            content: `🔓 تم إلغاء استلام التذكرة بواسطة <@${interaction.user.id}>.`
          });
        }

        if (id === 'tkt_call_staff') {
          const mentions = getCategoryMentions(ticket.categoryKey) || CONFIG.juniorRoles.map((r) => `<@&${r}>`).join(' ');
          return interaction.reply({
            content: `📣 تم طلب الإدارة بواسطة <@${interaction.user.id}> ${mentions || ''}`.trim()
          });
        }

        if (id === 'tkt_summon_user') {
          if (!staffMember && !isClaimer) {
            return interaction.reply({
              content: '❌ هذا الزر مخصص للإدارة فقط.',
              flags: MessageFlags.Ephemeral
            });
          }

          const summonModal = new ModalBuilder()
            .setCustomId('summon_search_modal')
            .setTitle('استدعاء عضو');
          const summonInput = new TextInputBuilder()
            .setCustomId('summon_search_input')
            .setLabel('اكتب أول حرفين من اليوزر (أو اليوزر كامل)')
            .setStyle(TextInputStyle.Short)
            .setMinLength(2)
            .setMaxLength(32)
            .setRequired(true);
          summonModal.addComponents(new ActionRowBuilder().addComponents(summonInput));
          return interaction.showModal(summonModal);
        }

        if (id === 'tkt_transfer') {
          if (!isManagementStaff(member)) {
            return interaction.reply({
              content: '❌ هذا الزر مخصص للإدارة العليا فقط.',
              flags: MessageFlags.Ephemeral
            });
          }
          const catMenu = new StringSelectMenuBuilder()
            .setCustomId('transfer_cat')
            .setPlaceholder('انقل التذكرة إلى قسم آخر')
            .addOptions(
              Object.values(CATEGORIES)
                .filter((c) => c.key !== ticket.categoryKey)
                .map((c) => ({
                  label: c.shortLabel.slice(0, 100),
                  value: c.key,
                  emoji: c.emoji
                }))
            );
          const staffMenu = new UserSelectMenuBuilder()
            .setCustomId('transfer_staff')
            .setPlaceholder('أو انقلها لإداري آخر')
            .setMinValues(1)
            .setMaxValues(1);
          return interaction.reply({
            content: '🔀 اختر وجهة نقل التذكرة:',
            components: [
              new ActionRowBuilder().addComponents(catMenu),
              new ActionRowBuilder().addComponents(staffMenu)
            ],
            flags: MessageFlags.Ephemeral
          });
        }

        if (id === 'tkt_menu') {
          return interaction.reply(buildTicketMoreMenuPayload(data.buttons));
        }

        if (id === 'tkt_rename') {
          if (!staffMember && !isClaimer) {
            return interaction.reply({
              content: '❌ هذا الزر مخصص للإدارة فقط.',
              flags: MessageFlags.Ephemeral
            });
          }
          const renameModal = new ModalBuilder()
            .setCustomId('ticket_rename_modal')
            .setTitle('تغيير اسم التذكرة');
          const renameInput = new TextInputBuilder()
            .setCustomId('ticket_rename_input')
            .setLabel('الاسم الجديد للتذكرة')
            .setStyle(TextInputStyle.Short)
            .setMinLength(1)
            .setMaxLength(90)
            .setValue(String(interaction.channel.name || '').slice(0, 90))
            .setRequired(true);
          renameModal.addComponents(new ActionRowBuilder().addComponents(renameInput));
          return interaction.showModal(renameModal);
        }

        if (id === 'tkt_call_user') {
          return interaction.reply({
            content: `🔔 نداء إلى صاحب التذكرة <@${ticket.ownerId}> بواسطة <@${interaction.user.id}>.`
          });
        }

        if (id === 'tkt_close') {
          const canCloseTicket =
            !isOwner &&
            (staffMember || isClaimer || isJuniorStaff(member) || isSeniorStaff(member) || isHighStaff(member));

          if (!canCloseTicket) {
            return interaction.reply({
              content: '❌ هذا الزر مخصص للإدارة فقط ولا يمكن لصاحب التذكرة أو الأعضاء استخدامه.',
              flags: MessageFlags.Ephemeral
            });
          }

          const closedById = interaction.user.id;
          await interaction.reply({
            content: `🔒 جاري إغلاق التذكرة بواسطة <@${closedById}>... بانتظار تقييم <@${ticket.ownerId}> خلال **12 ثانية**.`
          });

          const starRow = new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId(`rate_1_${interaction.channel.id}`).setLabel('1 ⭐').setStyle(ButtonStyle.Secondary),
            new ButtonBuilder().setCustomId(`rate_2_${interaction.channel.id}`).setLabel('2 ⭐').setStyle(ButtonStyle.Secondary),
            new ButtonBuilder().setCustomId(`rate_3_${interaction.channel.id}`).setLabel('3 ⭐').setStyle(ButtonStyle.Secondary),
            new ButtonBuilder().setCustomId(`rate_4_${interaction.channel.id}`).setLabel('4 ⭐').setStyle(ButtonStyle.Secondary),
            new ButtonBuilder().setCustomId(`rate_5_${interaction.channel.id}`).setLabel('5 ⭐').setStyle(ButtonStyle.Secondary)
          );

          const ratingPrompt = await interaction.channel.send({
            content: `⭐ <@${ticket.ownerId}> يرجى تقييم الإداري خلال **12 ثانية** (لو لم تقيّم سيتم احتساب 3 نجوم للإداري وتسجيل "العضو ماقيّم"):`,
            components: [starRow]
          });

          const ratingState = {
            stars: null,
            reason: null,
            submitted: false
          };

          client._pendingRatings = client._pendingRatings || new Map();
          client._pendingRatings.set(interaction.channel.id, ratingState);

          const collector = ratingPrompt.createMessageComponentCollector({
            time: 12000,
            filter: (btn) => btn.user.id === ticket.ownerId && btn.customId.startsWith('rate_')
          });

          collector.on('collect', async (starBtn) => {
            const pickedStars = Number(starBtn.customId.split('_')[1]);
            ratingState.stars = pickedStars;

            const reasonModal = new ModalBuilder()
              .setCustomId(`rating_reason_modal_${interaction.channel.id}`)
              .setTitle(`سبب التقييم (${pickedStars} نجوم)`);

            const reasonInput = new TextInputBuilder()
              .setCustomId('rating_reason_input')
              .setLabel('اكتب سبب التقييم')
              .setStyle(TextInputStyle.Paragraph)
              .setRequired(false);

            reasonModal.addComponents(new ActionRowBuilder().addComponents(reasonInput));
            await starBtn.showModal(reasonModal);
          });

          collector.on('end', async () => {
            await new Promise((r) => setTimeout(r, 1500));

            const latestData = loadData();
            const currentTicket = latestData.tickets[interaction.channel.id];
            if (!currentTicket) return;

            let finalStarsText;
            let finalReasonText;
            let starsToAdd = 0;

            if (ratingState.stars === null) {
              starsToAdd = 3;
              finalStarsText = 'العضو ماقيّم (+3 ⭐)';
              finalReasonText = 'العضو ماقيّم (تم احتساب 3 نجوم)';
            } else {
              starsToAdd = ratingState.stars;
              finalStarsText = `${ratingState.stars} / 5 ⭐`;
              finalReasonText = ratingState.reason && ratingState.reason.trim().length > 0
                ? ratingState.reason.trim()
                : 'لم يتم كتابة سبب';
            }

            latestData.ratingStats = latestData.ratingStats || {};
            let totalStarsForStaff = null;
            if (currentTicket.claimedBy) {
              latestData.ratingStats[currentTicket.claimedBy] =
                (latestData.ratingStats[currentTicket.claimedBy] || 0) + starsToAdd;
              totalStarsForStaff = latestData.ratingStats[currentTicket.claimedBy];
            }
            saveData(latestData);

            if (CONFIG.ratingsChannelId) {
              const ratingsCh = await client.channels.fetch(CONFIG.ratingsChannelId).catch(() => null);
              if (ratingsCh) {
                const totalStarsLine =
                  totalStarsForStaff !== null
                    ? `
• **إجمالي التقييمات:** **${totalStarsForStaff} ⭐**`
                    : '';

                await ratingsCh.send({
                  content:
                    `📊 **تقييم تذكرة جديدة**
` +
                    `• **العضو:** <@${currentTicket.ownerId}>
` +
                    `• **الإداري المستلم:** ${currentTicket.claimedBy ? `<@${currentTicket.claimedBy}>` : 'غير مستلمة'}
` +
                    `• **التقييم:** ${finalStarsText}
` +
                    `• **السبب:** ${finalReasonText}` +
                    totalStarsLine
                }).catch(() => null);
              }
            }

            const allMessages = [];
            let lastId;
            while (true) {
              const batch = await interaction.channel.messages.fetch({
                limit: 100,
                ...(lastId ? { before: lastId } : {})
              }).catch(() => null);
              if (!batch || batch.size === 0) break;
              allMessages.push(...batch.values());
              lastId = batch.last().id;
            }
            allMessages.reverse();

            const enrichedMessages = allMessages.map((m) => ({
              createdTimestamp: m.createdTimestamp,
              content: m.content,
              embeds: m.embeds,
              attachments: m.attachments,
              author: {
                tag: m.member?.displayName || m.author?.globalName || m.author?.tag || m.author?.username || 'Unknown',
                username: m.author?.username || '',
                avatarURL: m.author?.displayAvatarURL({ extension: 'png', size: 128 }) || ''
              }
            }));

            const claimedMember = currentTicket.claimedBy
              ? await interaction.guild.members.fetch(currentTicket.claimedBy).catch(() => null)
              : null;

            const htmlContent = buildTranscriptHtml({
              guildName: interaction.guild.name,
              channelName: interaction.channel.name,
              ownerId: currentTicket.ownerId,
              claimedById: currentTicket.claimedBy,
              claimedByName: claimedMember?.displayName || claimedMember?.user?.tag || (currentTicket.claimedBy ? currentTicket.claimedBy : 'غير مستلمة'),
              claimedByAvatar: claimedMember?.user?.displayAvatarURL({ extension: 'png', size: 128 }) || '',
              closedById,
              ratingText: finalStarsText,
              reasonText: finalReasonText,
              messages: enrichedMessages
            });

            if (CONFIG.ticketLogChannelId) {
              const logCh = await client.channels.fetch(CONFIG.ticketLogChannelId).catch(() => null);
              if (logCh) {
                const highMentions = CONFIG.highRoles.map((id) => `<@&${id}>`).join(' ');
                const file = new AttachmentBuilder(Buffer.from(htmlContent, 'utf8'), {
                  name: `transcript-${interaction.channel.name}.html`
                });

                await logCh.send({
                  content:
                    `${highMentions ? `${highMentions}
` : ''}` +
                    `📁 **سجل تذكرة مغلقة:** \`${interaction.channel.name}\`
` +
                    `• **صاحب التذكرة:** <@${currentTicket.ownerId}>
` +
                    `• **المستلم:** ${currentTicket.claimedBy ? `<@${currentTicket.claimedBy}>` : 'غير مستلمة'}
` +
                    `• **أغلقها:** <@${closedById}>
` +
                    `• **التقييم:** ${finalStarsText}`,
                  files: [file]
                }).catch(() => null);
              }
            }

            delete latestData.tickets[interaction.channel.id];
            saveData(latestData);
            client._pendingRatings?.delete(interaction.channel.id);

            await interaction.channel.delete('Ticket closed').catch(() => null);
          });
        }
      }
    }

    if (
      (interaction.isStringSelectMenu() && interaction.customId === 'transfer_cat') ||
      (interaction.isUserSelectMenu() && interaction.customId === 'transfer_staff')
    ) {
      const trData = loadData();
      const trTicket = trData.tickets[interaction.channel?.id];
      if (!trTicket) {
        return interaction.update({ content: '❌ هذه الروم ليست مسجلة كتذكرة نشطة.', components: [] });
      }
      if (!isManagementStaff(interaction.member)) {
        return interaction.update({ content: '❌ هذا الزر مخصص للإدارة العليا فقط.', components: [] });
      }
      const trChannel = interaction.channel;
      const trGuild = interaction.guild;

      if (interaction.customId === 'transfer_cat') {
        const newKey = interaction.values[0];
        const newCat = CATEGORIES[newKey];
        const oldKey = trTicket.categoryKey;
        if (!newCat || newKey === oldKey) {
          return interaction.update({ content: '❌ قسم غير صالح.', components: [] });
        }
        await interaction.update({ content: `⏳ جاري نقل التذكرة إلى ${newCat.shortLabel}...`, components: [] });

        const oldRoles = getStaffRoleIdsForCategory(trGuild, oldKey);
        const newRoles = getStaffRoleIdsForCategory(trGuild, newKey);
        try {
          for (const roleId of oldRoles) {
            if (!newRoles.includes(roleId) && trGuild.roles.cache.has(roleId)) {
              await trChannel.permissionOverwrites.delete(roleId).catch(() => null);
            }
          }
          for (const roleId of newRoles) {
            if (trGuild.roles.cache.has(roleId)) {
              await trChannel.permissionOverwrites.edit(roleId, {
                ViewChannel: true,
                SendMessages: true,
                ReadMessageHistory: true,
                AttachFiles: true
              }).catch(() => null);
            }
          }
          const prefix = `${oldKey}-`;
          if (!trTicket.renamed && trChannel.name.startsWith(prefix)) {
            await trChannel.setName(`${newKey}-${trChannel.name.slice(prefix.length)}`.slice(0, 90)).catch(() => null);
          }
        } catch (e) {
          console.error('Ticket transfer category error:', e);
        }

        trTicket.categoryKey = newKey;
        trTicket.transferHistory = trTicket.transferHistory || [];
        trTicket.transferHistory.push({ type: 'category', from: oldKey, to: newKey, by: interaction.user.id, at: new Date().toISOString() });
        saveData(trData);

        const newMentions = getCategoryMentions(newKey);
        await trChannel.send({
          content: `🔀 تم نقل التذكرة من **${CATEGORIES[oldKey]?.shortLabel || oldKey}** إلى **${newCat.shortLabel}** بواسطة <@${interaction.user.id}>. ${newMentions}`.trim(),
          allowedMentions: { users: [], roles: newMentions ? [...newMentions.matchAll(/<@&(\d+)>/g)].map((m) => m[1]) : [] }
        });
        return;
      }

      const targetId = interaction.values[0];
      const targetMember = await trGuild.members.fetch(targetId).catch(() => null);
      if (!targetMember || targetMember.user.bot) {
        return interaction.update({ content: '❌ اختر إداري صالح (مش بوت).', components: [] });
      }
      if (targetId === trTicket.ownerId || !isAnyStaff(targetMember)) {
        return interaction.update({ content: '❌ هذا العضو ليس من الإدارة.', components: [] });
      }
      await interaction.update({ content: `⏳ جاري نقل التذكرة إلى <@${targetId}>...`, components: [] });

      await trChannel.permissionOverwrites.edit(targetId, {
        ViewChannel: true,
        SendMessages: true,
        ReadMessageHistory: true,
        AttachFiles: true
      }).catch(() => null);

      const prevClaimer = trTicket.claimedBy;
      trTicket.claimedBy = targetId;
      trTicket.claimedHistory = trTicket.claimedHistory || [];
      if (!trTicket.claimedHistory.includes(targetId)) trTicket.claimedHistory.push(targetId);
      trTicket.transferHistory = trTicket.transferHistory || [];
      trTicket.transferHistory.push({ type: 'staff', from: prevClaimer || null, to: targetId, by: interaction.user.id, at: new Date().toISOString() });
      saveData(trData);
      await refreshTicketMessageButtons(trChannel, trData, trTicket);

      return trChannel.send({
        content: `🔀 تم نقل التذكرة إلى <@${targetId}> بواسطة <@${interaction.user.id}>.`,
        allowedMentions: { users: [targetId] }
      });
    }

    if (interaction.isStringSelectMenu() && interaction.customId.startsWith('summon_pick_')) {
      const pickData = loadData();
      const pickTicket = pickData.tickets[interaction.channel?.id];
      if (!pickTicket) {
        return interaction.update({ content: '❌ هذه الروم ليست مسجلة كتذكرة نشطة.', components: [] });
      }
      const pickOwner = interaction.user.id === pickTicket.ownerId;
      const pickStaff = isAnyStaff(interaction.member, pickTicket) && !pickOwner;
      if (!pickStaff && pickTicket.claimedBy !== interaction.user.id) {
        return interaction.update({ content: '❌ هذا الزر مخصص للإدارة فقط.', components: [] });
      }
      const pickedId = interaction.values[0];
      await interaction.update({ content: `✅ تم استدعاء <@${pickedId}>.`, components: [] });
      return interaction.channel.send({
        content: `📣 استدعاء <@${pickedId}> إلى التذكرة بواسطة <@${interaction.user.id}>.`,
        allowedMentions: { users: [pickedId] }
      });
    }

    if (interaction.isModalSubmit()) {
      if (interaction.customId === 'ticket_rename_modal') {
        const rData = loadData();
        const rTicket = rData.tickets[interaction.channel.id];
        if (!rTicket) {
          return interaction.reply({
            content: '❌ هذه الروم ليست مسجلة كتذكرة نشطة.',
            flags: MessageFlags.Ephemeral
          });
        }
        const rMember = interaction.member;
        const rIsOwner = interaction.user.id === rTicket.ownerId;
        const rStaff = isAnyStaff(rMember, rTicket) && !rIsOwner;
        const rClaimer = rTicket.claimedBy === interaction.user.id;
        if (!rStaff && !rClaimer) {
          return interaction.reply({
            content: '❌ هذا الزر مخصص للإدارة فقط.',
            flags: MessageFlags.Ephemeral
          });
        }
        const rCfg = rData.buttons.rename;
        if (rCfg?.roleId && !rMember.roles.cache.has(rCfg.roleId) && !rMember.permissions.has(PermissionFlagsBits.Administrator)) {
          return interaction.reply({
            content: '❌ ليس لديك الرول المحدد لاستخدام هذا الزر.',
            flags: MessageFlags.Ephemeral
          });
        }

        const rawName = (interaction.fields.getTextInputValue('ticket_rename_input') || '').trim();
        const newName = rawName.replace(/\s+/g, '-').slice(0, 100);
        if (!newName) {
          return interaction.reply({ content: '❌ اكتب اسم صالح.', flags: MessageFlags.Ephemeral });
        }

        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        try {
          const oldName = interaction.channel.name;
          await Promise.race([
            interaction.channel.setName(newName, `Ticket rename by ${interaction.user.tag}`),
            new Promise((_, reject) => setTimeout(() => reject(new Error('rename_timeout')), 10000))
          ]);
          rTicket.renamed = true;
          rTicket.renamedAt = new Date().toISOString();
          saveData(rData);
          await interaction.editReply({ content: `✅ تم تغيير اسم التذكرة إلى **${interaction.channel.name}**.` });
          await interaction.channel
            .send({ content: `✏️ <@${interaction.user.id}> غيّر اسم التذكرة من \`${oldName}\` إلى \`${interaction.channel.name}\`.`, allowedMentions: { parse: [] } })
            .catch(() => {});
        } catch (e) {
          console.error('Ticket rename error:', e);
          const limited = e && e.message === 'rename_timeout';
          await interaction.editReply({
            content: limited
              ? '⏳ ديسكورد بيحد تغيير اسم الروم (مرتين كل 10 دقايق). جرّب بعد شوية.'
              : '❌ ما قدرتش أغير الاسم. تأكد إن البوت معاه صلاحية Manage Channels.'
          });
        }
        return;
      }

      if (interaction.customId === 'summon_search_modal') {
        const rawQuery = (interaction.fields.getTextInputValue('summon_search_input') || '').trim();
        const q = rawQuery.replace(/^@/, '').toLowerCase();
        if (q.length < 2) {
          return interaction.reply({ content: '❌ اكتب حرفين على الأقل.', flags: MessageFlags.Ephemeral });
        }
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        const found = new Map();
        try {
          const apiResults = await interaction.guild.members.search({ query: q, limit: 25 });
          apiResults.forEach((m) => found.set(m.id, m));
        } catch (e) {
          console.error('Summon member search error:', e);
        }
        interaction.guild.members.cache.forEach((m) => {
          const names = [m.user.username, m.user.globalName, m.displayName].filter(Boolean).map((n) => n.toLowerCase());
          if (names.some((n) => n.includes(q))) found.set(m.id, m);
        });

        const rank = (m) => {
          const names = [m.user.username, m.user.globalName, m.displayName].filter(Boolean).map((n) => n.toLowerCase());
          if (names.some((n) => n === q)) return 0;
          if (names.some((n) => n.startsWith(q))) return 1;
          return 2;
        };
        const matches = [...found.values()]
          .filter((m) => !m.user.bot)
          .sort((a, b) => rank(a) - rank(b))
          .slice(0, 25);

        if (!matches.length) {
          return interaction.editReply({ content: '❌ ما لقيت أي عضو بهذا الاسم.' });
        }

        const menu = new StringSelectMenuBuilder()
          .setCustomId(`summon_pick_${interaction.user.id}`)
          .setPlaceholder('اختر العضو')
          .addOptions(matches.map((m) => ({
            label: (m.displayName || m.user.username).slice(0, 100),
            description: `@${m.user.username}`.slice(0, 100),
            value: m.id
          })));
        return interaction.editReply({
          content: `🔎 نتائج البحث عن "${rawQuery}":`,
          components: [new ActionRowBuilder().addComponents(menu)]
        });
      }

      if (interaction.customId.startsWith('ticket_reason_modal_')) {
        const catKey = interaction.customId.replace('ticket_reason_modal_', '');
        const category = CATEGORIES[catKey];
        if (!category) return;

        if (isTicketBlacklisted(interaction.user.id)) {
          return interaction.reply({
            content: BLACKLIST_MESSAGE,
            flags: MessageFlags.Ephemeral
          });
        }

        const submittedReason = (interaction.fields.getTextInputValue('ticket_reason_input') || '').trim();
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        const channel = await createTicketChannelForInteraction({
          guild: interaction.guild,
          member: interaction.member,
          clientInstance: client,
          catKey,
          category,
          submittedReason
        });

        return interaction.editReply({
          content: `✅ تم فتح تذكرتك بنجاح: <#${channel.id}>`
        });
      }

      if (interaction.customId.startsWith('rating_reason_modal_')) {
        const channelId = interaction.customId.replace('rating_reason_modal_', '');
        const reasonValue = (interaction.fields.getTextInputValue('rating_reason_input') || '').trim();
        const pendingMap = client._pendingRatings;
        if (pendingMap && pendingMap.has(channelId)) {
          const state = pendingMap.get(channelId);
          state.reason = reasonValue;
          state.submitted = true;
        }
        return interaction.reply({
          content: '✅ تم تسجيل تقييمك وسببك بنجاح، جاري إغلاق التذكرة...',
          flags: MessageFlags.Ephemeral
        });
      }
    }
  } catch (err) {
    console.error('Interaction handling error:', err);
    if (interaction.isRepliable() && !interaction.replied && !interaction.deferred) {
      await interaction.reply({
        content: '❌ حدث خطأ أثناء تنفيذ العملية، حاول مرة أخرى.',
        flags: MessageFlags.Ephemeral
      }).catch(() => null);
    }
  }
});

client.login(process.env.DISCORD_TOKEN);
