import { NextResponse } from 'next/server';

export async function POST(request) {
  try {
    const { zoneName, durationSeconds, imageBase64 } = await request.json();

    const token = process.env.TELEGRAM_BOT_TOKEN;
    const chatId = process.env.TELEGRAM_CHAT_ID;

    if (!token || !chatId) {
      return NextResponse.json(
        { error: 'Telegram credentials missing in .env.local' },
        { status: 500 }
      );
    }

    const caption = `🚨 *Surveillance Alert*\n\n⚠️ Person standing in *${zoneName}* for *${durationSeconds} seconds*.\n🕒 Time: ${new Date().toLocaleTimeString()}`;

    if (imageBase64) {
      // Convert base64 dataURL to Blob for Telegram sendPhoto
      const base64Data = imageBase64.replace(/^data:image\/\w+;base64,/, '');
      const buffer = Buffer.from(base64Data, 'base64');
      const blob = new Blob([buffer], { type: 'image/jpeg' });

      const formData = new FormData();
      formData.append('chat_id', chatId);
      formData.append('caption', caption);
      formData.append('parse_mode', 'Markdown');
      formData.append('photo', blob, 'alert_snapshot.jpg');

      const res = await fetch(`https://api.telegram.org/bot${token}/sendPhoto`, {
        method: 'POST',
        body: formData,
      });

      const data = await res.json();
      return NextResponse.json({ success: true, data });
    } else {
      // Fallback text message
      const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          text: caption,
          parse_mode: 'Markdown',
        }),
      });

      const data = await res.json();
      return NextResponse.json({ success: true, data });
    }
  } catch (error) {
    return NextResponse.json(
      { error: error.message || 'Failed to send alert' },
      { status: 500 }
    );
  }
}