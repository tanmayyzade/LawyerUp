import { config } from '../config.js';

const consoleProvider = {
  name: 'console',
  async send(phone, whenText) {
    if (!config.isTest) console.log(`[reminder] ${phone} -> ${whenText} (phone provider: not sent)`);
  },
};

const whatsappProvider = {
  name: 'meta_whatsapp',
  async send(phone, whenText) {
    const { whatsappToken, whatsappPhoneNumberId, whatsappTemplate, whatsappLanguage } = config.reminders;
    if (!whatsappToken || !whatsappPhoneNumberId) throw new Error('WHATSAPP_TOKEN / WHATSAPP_PHONE_NUMBER_ID are not set.');
    const res = await fetch(`https://graph.facebook.com/v20.0/${whatsappPhoneNumberId}/messages`, {
      method: 'POST',
      headers: { authorization: `Bearer ${whatsappToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp', to: phone.replace('+', ''), type: 'template',
        template: { name: whatsappTemplate, language: { code: whatsappLanguage }, components: [{ type: 'body', parameters: [{ type: 'text', text: whenText }] }] },
      }),
    });
    if (!res.ok) throw new Error(`WhatsApp reminder failed (${res.status})`);
  },
};

export const reminderProvider = () => ({ console: consoleProvider, meta_whatsapp: whatsappProvider }[config.reminders.provider] || consoleProvider);
export const sendReminderQuietly = (phone, whenText) => phone ? reminderProvider().send(phone, whenText).catch((err) => console.error(`[reminder] ${err.message}`)) : Promise.resolve();
