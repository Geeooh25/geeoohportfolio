const crypto = require('crypto');
const express = require('express');
const router = express.Router();

const Conversation = require('../models/Conversation');
const Contact = require('../models/Contact');
const HandoverRequest = require('../models/HandoverRequest');
const Message = require('../models/Message');
const NotificationLog = require('../models/NotificationLog');

const { hashToken, saveMessage, sanitizeConversation } = require('../services/chatService');
const {
  markConversationHumanActive,
  updateConversationHandoverState
} = require('../services/handoverService');
const {
  sendTelegramOwnerMessage,
  answerCallbackQuery,
  editTelegramMessageReplyMarkup
} = require('../services/telegramService');
const {
  normalizePhone,
  verifyWhatsAppWebhookSignature,
  sendWhatsAppText
} = require('../utils/whatsapp');

function safeTimingEquals(a, b) {
  if (!a || !b) return false;
  const bufA = Buffer.from(String(a), 'utf8');
  const bufB = Buffer.from(String(b), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

async function resolveConversationByShortRefOrFallback(shortRef) {
  if (shortRef) {
    const cleanRef = String(shortRef).trim().toUpperCase();
    const conv = await Conversation.findOne({ 'metadata.shortRef': cleanRef }).sort({ lastMessageAt: -1 });
    if (conv) return conv;
    const ho = await HandoverRequest.findOne({ shortRef: cleanRef }).sort({ createdAt: -1 });
    if (ho) return Conversation.findOne({ conversationId: ho.conversationId });
    const exact = await Conversation.findOne({ conversationId: shortRef });
    if (exact) return exact;
    return null;
  }

  const openConvs = await Conversation.find({
    status: { $in: ['waiting', 'human_active', 'requested'] }
  })
    .sort({ lastMessageAt: -1 })
    .limit(2);

  return openConvs.length === 1 ? openConvs[0] : null;
}

async function relayOwnerReply({ io, conversation, text, channel, providerMessageId }) {
  const cid = conversation.conversationId;
  await markConversationHumanActive({ io, conversationId: cid, channel });

  const { message, duplicate } = await saveMessage({
    conversationId: cid,
    senderType: 'admin',
    type: 'admin',
    sender: { name: 'Ganiyu Usman', email: 'admin@geeooh.dev' },
    content: text,
    source: channel,
    providerMessageId,
    delivered: true
  });

  await Conversation.updateOne({ conversationId: cid }, { $set: { unreadCount: 0 } });

  if (!duplicate) {
    if (io) {
      io.to(cid).emit('new-message', message);
      io.to(cid).emit('admin-reply', message);
      io.to('admin-room').emit('admin-notification', {
        type: 'new-message',
        message,
        timestamp: new Date()
      });
    }

    // If visitor has verified WhatsApp continuation enabled, mirror reply to visitor on WhatsApp
    try {
      const fullConv = await Conversation.findOne({ conversationId: cid }).populate('contactRef').lean();
      if (fullConv?.contactRef?.verifiedChannels?.whatsapp && fullConv?.contactRef?.whatsappPhone) {
        await sendWhatsAppText(fullConv.contactRef.whatsappPhone, `Ganiyu (GEEOOH): ${text}`);
      }
    } catch (_) {}
  }

  return { message, duplicate };
}

// ============================================================
// PHASE 6: PRIVATE TELEGRAM WEBHOOK
// POST /api/webhooks/telegram
// ============================================================
router.post('/telegram', async (req, res) => {
  try {
    const expectedSecret = process.env.TELEGRAM_WEBHOOK_SECRET;
    if (expectedSecret) {
      const incomingSecret = req.headers['x-telegram-bot-api-secret-token'];
      if (!safeTimingEquals(incomingSecret, expectedSecret)) {
        return res.status(403).json({ ok: false, message: 'Invalid Telegram webhook secret' });
      }
    }

    const update = req.body || {};
    const ownerId = process.env.TELEGRAM_OWNER_ID ? String(process.env.TELEGRAM_OWNER_ID).trim() : '';
    const io = req.app.get('io');

    // Handle inline keyboard callback button clicks first
    if (update.callback_query) {
      const cq = update.callback_query;
      const fromId = String(cq.from?.id || '');
      if (!ownerId || fromId !== ownerId) {
        await answerCallbackQuery(cq.id, 'Unauthorized', true);
        return res.status(200).json({ ok: true, ignored: true });
      }
      const data = String(cq.data || '').trim();
      const cbMatch = data.match(/^act:(resolve|ai|reopen|help):([a-zA-Z0-9_-]+)$/);
      if (!cbMatch) {
        await answerCallbackQuery(cq.id, 'Unknown action');
        return res.status(200).json({ ok: true });
      }
      const [, act, ref] = cbMatch;
      const target = await resolveConversationByShortRefOrFallback(ref);
      if (!target) {
        await answerCallbackQuery(cq.id, `Conversation #${ref} not found`, true);
        return res.status(200).json({ ok: true });
      }
      const refLabel = target.metadata?.shortRef || ref;
      if (act === 'help') {
        await answerCallbackQuery(cq.id, `Use /reply ${refLabel} <message> or swipe-reply to this alert.`, true);
        return res.status(200).json({ ok: true });
      }
      const mappedAction = act === 'resolve' ? 'resolve' : act === 'ai' ? 'return_to_ai' : 'reopen';
      await updateConversationHandoverState({ io, conversationId: target.conversationId, action: mappedAction });
      await answerCallbackQuery(cq.id, `#${refLabel}: ${mappedAction}`);
      if (cq.message?.chat?.id && cq.message?.message_id) {
        await editTelegramMessageReplyMarkup(cq.message.chat.id, cq.message.message_id, {
          inline_keyboard: [[{ text: 'Reopen Handover', callback_data: `act:reopen:${refLabel}` }]]
        });
      }
      await sendTelegramOwnerMessage(`Conversation #${refLabel} updated (${mappedAction}).`);
      return res.status(200).json({ ok: true });
    }

    const msg = update.message || update.edited_message;
    if (!msg) {
      return res.status(200).json({ ok: true, ignored: true });
    }

    const senderId = String(msg.from?.id || '');
    const chatId = String(msg.chat?.id || '');

    // Strictly allow ONLY the portfolio owner to use this bot
    if (!ownerId || senderId !== ownerId || chatId !== ownerId) {
      return res.status(200).json({ ok: true, ignored: true });
    }

    const providerMsgId = `tg_msg_${msg.message_id}`;
    const existing = await Message.findOne({ providerMessageId: providerMsgId }).lean();
    if (existing) {
      return res.status(200).json({ ok: true, duplicate: true });
    }

    const rawText = String(msg.text || msg.caption || '').trim();
    if (!rawText) {
      return res.status(200).json({ ok: true, ignored: true });
    }

    // Parse explicit commands: /resolve <REF>, /ai <REF>, /reply <REF> <TEXT>
    let match = rawText.match(/^\/(resolve|ai)\s+([a-zA-Z0-9_-]+)/i);
    if (match) {
      const cmd = match[1].toLowerCase();
      const ref = match[2];
      const target = await resolveConversationByShortRefOrFallback(ref);
      if (!target) {
        await sendTelegramOwnerMessage(`Could not find conversation #${ref}.`);
        return res.status(200).json({ ok: true });
      }
      const action = cmd === 'resolve' ? 'resolve' : 'return_to_ai';
      await updateConversationHandoverState({ io, conversationId: target.conversationId, action });
      await sendTelegramOwnerMessage(`✅ Conversation #${target.metadata?.shortRef || ref} updated (${action}).`);
      return res.status(200).json({ ok: true });
    }

    let targetConversation = null;
    let replyBody = rawText;

    // Priority 1: explicit /reply <REF> <MESSAGE> or #<REF> <MESSAGE>
    const replyCmd = rawText.match(/^(?:\/reply\s+|#)([a-zA-Z0-9_-]+)\s+([\s\S]+)$/i);
    if (replyCmd) {
      targetConversation = await resolveConversationByShortRefOrFallback(replyCmd[1]);
      replyBody = replyCmd[2].trim();
    }

    // Priority 2: Telegram native swipe/reply to a notification message
    if (!targetConversation && msg.reply_to_message?.message_id) {
      const log = await NotificationLog.findOne({
        channel: 'telegram',
        providerMessageId: String(msg.reply_to_message.message_id)
      }).lean();
      if (log?.conversationId) {
        targetConversation = await Conversation.findOne({ conversationId: log.conversationId });
      }
    }

    // Priority 3: single unambiguous active/waiting handover
    if (!targetConversation) {
      targetConversation = await resolveConversationByShortRefOrFallback(null);
    }

    if (!targetConversation) {
      await sendTelegramOwnerMessage(
        'Could not identify which website visitor you are replying to. Swipe-reply to an alert message, or type: /reply <REF> <message>'
      );
      return res.status(200).json({ ok: true });
    }

    await relayOwnerReply({
      io,
      conversation: targetConversation,
      text: replyBody,
      channel: 'telegram',
      providerMessageId: providerMsgId
    });

    const refLabel = targetConversation.metadata?.shortRef || targetConversation.conversationId.slice(-5).toUpperCase();
    await sendTelegramOwnerMessage(
      `✅ Delivered to ${targetConversation.visitorName || 'Visitor'} (#${refLabel})`,
      { replyToMessageId: msg.message_id }
    );

    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error('Telegram webhook error:', err.message);
    return res.status(200).json({ ok: true });
  }
});

// ============================================================
// PHASE 7 & 8: META WHATSAPP CLOUD API WEBHOOK
// GET & POST /api/webhooks/whatsapp
// ============================================================
router.get('/whatsapp', (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];
  const expectedToken = process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN;

  if (mode === 'subscribe' && expectedToken && safeTimingEquals(token, expectedToken)) {
    return res.status(200).send(String(challenge || ''));
  }
  return res.status(403).send('Forbidden');
});

router.post('/whatsapp', async (req, res) => {
  try {
    const appSecret = process.env.WHATSAPP_APP_SECRET;
    if (appSecret) {
      const sig = req.headers['x-hub-signature-256'];
      if (!verifyWhatsAppWebhookSignature(req.rawBody, sig)) {
        return res.status(401).json({ success: false, message: 'Invalid WhatsApp signature' });
      }
    }

    const body = req.body || {};
    const entries = Array.isArray(body.entry) ? body.entry : [];
    const io = req.app.get('io');
    const adminNumber = normalizePhone(process.env.WHATSAPP_ADMIN_NUMBER);

    for (const entry of entries) {
      const changes = Array.isArray(entry.changes) ? entry.changes : [];
      for (const change of changes) {
        const value = change.value || {};

        // Update delivery / read receipts for previously sent WhatsApp messages
        if (Array.isArray(value.statuses)) {
          for (const st of value.statuses) {
            if (!st.id || !st.status) continue;
            const mapped =
              st.status === 'read'
                ? { read: true, delivered: true, deliveryStatus: 'read' }
                : st.status === 'delivered'
                  ? { delivered: true, deliveryStatus: 'delivered' }
                  : null;
            if (mapped) {
              await Message.updateOne({ providerMessageId: String(st.id) }, { $set: mapped }).catch(() => {});
            }
          }
        }

        if (!Array.isArray(value.messages)) continue;

        for (const m of value.messages) {
          const waMsgId = String(m.id || '');
          if (!waMsgId) continue;

          const duplicate = await Message.findOne({ providerMessageId: waMsgId }).lean();
          if (duplicate) continue;

          const fromPhone = normalizePhone(m.from);
          const msgText = String(
            m.text?.body || m.button?.text || m.interactive?.button_reply?.title || ''
          ).trim();
          if (!msgText) continue;

          // ── Case A: Inbound message from Owner WhatsApp ───────────────
          if (adminNumber && fromPhone === adminNumber) {
            const buttonReplyId = String(m.interactive?.button_reply?.id || '').trim();
            const btnMatch = buttonReplyId.match(/^ho_(resolve|ai|reopen):([a-zA-Z0-9_-]+)$/);
            if (btnMatch) {
              const [, btnAct, ref] = btnMatch;
              const target = await resolveConversationByShortRefOrFallback(ref);
              if (target) {
                const action = btnAct === 'resolve' ? 'resolve' : btnAct === 'ai' ? 'return_to_ai' : 'reopen';
                await updateConversationHandoverState({ io, conversationId: target.conversationId, action });
                await sendWhatsAppText(adminNumber, `Conversation #${target.metadata?.shortRef || ref} updated (${action}).`);
              } else {
                await sendWhatsAppText(adminNumber, `Could not find conversation #${ref}.`);
              }
              continue;
            }

            const cmdMatch = msgText.match(/^#(resolve|ai|reopen)\s+([a-zA-Z0-9_-]+)/i);
            if (cmdMatch) {
              const cmd = cmdMatch[1].toLowerCase();
              const action = cmd === 'resolve' ? 'resolve' : cmd === 'ai' ? 'return_to_ai' : 'reopen';
              const target = await resolveConversationByShortRefOrFallback(cmdMatch[2]);
              if (target) {
                await updateConversationHandoverState({ io, conversationId: target.conversationId, action });
                await sendWhatsAppText(adminNumber, `#${target.metadata?.shortRef || cmdMatch[2]} marked ${action}.`);
              } else {
                await sendWhatsAppText(adminNumber, `Could not find conversation #${cmdMatch[2]}.`);
              }
              continue;
            }

            let targetConv = null;
            let replyBody = msgText;

            const refPrefix = msgText.match(/^#([a-zA-Z0-9_-]+)\s+([\s\S]+)$/);
            if (refPrefix) {
              targetConv = await resolveConversationByShortRefOrFallback(refPrefix[1]);
              replyBody = refPrefix[2].trim();
            }

            if (!targetConv && m.context?.id) {
              const log = await NotificationLog.findOne({
                channel: 'whatsapp',
                providerMessageId: String(m.context.id)
              }).lean();
              if (log?.conversationId) {
                targetConv = await Conversation.findOne({ conversationId: log.conversationId });
              }
            }

            if (!targetConv) {
              targetConv = await resolveConversationByShortRefOrFallback(null);
            }

            if (!targetConv) {
              await sendWhatsAppText(
                adminNumber,
                'Could not match your reply to a website chat. Reply directly to a handover alert message or start with #<REF> your message.'
              );
              continue;
            }

            await relayOwnerReply({
              io,
              conversation: targetConv,
              text: replyBody,
              channel: 'whatsapp',
              providerMessageId: waMsgId
            });
            continue;
          }

          // ── Case B: Visitor verification link code (Phase 8) ──────────
          const linkMatch = msgText.match(/GEEOOH-[A-Z0-9]{6,12}/i);
          if (linkMatch) {
            const codeUpper = linkMatch[0].toUpperCase();
            const tokenHash = hashToken(codeUpper);
            const conv = await Conversation.findOne({
              'whatsappLink.tokenHash': tokenHash,
              'whatsappLink.status': 'pending',
              'whatsappLink.expiresAt': { $gt: new Date() }
            });

            if (conv) {
              conv.whatsappLink.status = 'linked';
              conv.whatsappLink.linkedAt = new Date();
              conv.whatsappLink.tokenHash = undefined;
              conv.lastMessageAt = new Date();
              conv.metadata = { ...(conv.metadata || {}), whatsappLinked: true };
              await conv.save();

              if (conv.contactRef) {
                await Contact.updateOne(
                  { _id: conv.contactRef },
                  {
                    $set: {
                      whatsappPhone: fromPhone,
                      phone: fromPhone,
                      'verifiedChannels.whatsapp': true
                    }
                  }
                );
              }

              const { message: sysMsg } = await saveMessage({
                conversationId: conv.conversationId,
                senderType: 'system',
                type: 'system',
                sender: { name: 'System' },
                content: 'WhatsApp verified & connected to this conversation.',
                source: 'whatsapp',
                providerMessageId: waMsgId,
                delivered: true
              });

              if (io) {
                io.to(conv.conversationId).emit('new-message', sysMsg);
                io.to(conv.conversationId).emit('chat:session', {
                  conversationId: conv.conversationId,
                  conversation: sanitizeConversation(conv)
                });
                io.to('admin-room').emit('conversation-updated', sanitizeConversation(conv));
              }

              await sendWhatsAppText(
                fromPhone,
                '✅ Your WhatsApp is now linked to your GEEOOH portfolio chat! Any messages you send here will appear in the same thread with Ganiyu.'
              );
              continue;
            }
          }

          // ── Case C: Verified visitor WhatsApp message OR isolated WhatsApp thread ──
          const matchingContacts = await Contact.find({
            whatsappPhone: fromPhone,
            'verifiedChannels.whatsapp': true
          })
            .select('_id name')
            .lean();

          let contact = matchingContacts[0] || null;
          let conv = null;
          if (matchingContacts.length) {
            conv = await Conversation.findOne({
              contactRef: { $in: matchingContacts.map((c) => c._id) }
            }).sort({ lastMessageAt: -1 });
          }

          if (!contact || !conv) {
            const waGuestId = `wa_${fromPhone}`;
            contact = await Contact.findOneAndUpdate(
              { guestId: waGuestId },
              {
                $setOnInsert: {
                  guestId: waGuestId,
                  name: value.contacts?.[0]?.profile?.name || `WhatsApp +${fromPhone}`,
                  channel: 'whatsapp',
                  phone: fromPhone,
                  whatsappPhone: fromPhone,
                  'verifiedChannels.whatsapp': true
                },
                $set: { lastSeenAt: new Date() }
              },
              { upsert: true, new: true }
            );

            const waCid = `conv_wa_${fromPhone}`;
            conv = await Conversation.findOneAndUpdate(
              { conversationId: waCid },
              {
                $setOnInsert: {
                  conversationId: waCid,
                  contactRef: contact._id,
                  guestId: waGuestId,
                  channel: 'whatsapp',
                  status: 'ai_active',
                  visitorName: contact.name
                }
              },
              { upsert: true, new: true }
            );
          }

          const { message: savedVisitorMsg } = await saveMessage({
            conversationId: conv.conversationId,
            senderType: 'visitor',
            type: 'visitor',
            sender: { name: conv.visitorName || contact.name },
            content: msgText,
            source: 'whatsapp',
            providerMessageId: waMsgId,
            delivered: true
          });

          if (io) {
            io.to(conv.conversationId).emit('new-message', savedVisitorMsg);
            io.to('admin-room').emit('admin-notification', {
              type: 'new-message',
              message: savedVisitorMsg,
              timestamp: new Date()
            });
          }
        }
      }
    }

    return res.status(200).json({ success: true });
  } catch (err) {
    console.error('WhatsApp webhook error:', err.message);
    return res.status(200).json({ success: true });
  }
});

module.exports = router;
