export async function POST(
  request
) {
  console.log(
    "=============================="
  );

  console.log(
    "TELEGRAM: Alert request received"
  );

  try {
    const body =
      await request.json();

    const image =
      body?.image;

    const title =
      body?.title ||
      "AI Home Security Alert";

    const description =
      body?.description ||
      "Security event detected.";

    if (!image) {
      return Response.json(
        {
          success: false,

          error:
            "No image supplied.",
        },
        {
          status: 400,
        }
      );
    }

    const botToken =
      process.env
        .TELEGRAM_BOT_TOKEN;

    const chatId =
      process.env
        .TELEGRAM_CHAT_ID;

    // ==================================================
    // CHECK ENVIRONMENT VARIABLES
    // ==================================================

    if (!botToken) {
      console.error(
        "TELEGRAM: TELEGRAM_BOT_TOKEN missing"
      );

      return Response.json(
        {
          success: false,

          error:
            "TELEGRAM_BOT_TOKEN is missing.",
        },
        {
          status: 500,
        }
      );
    }

    if (!chatId) {
      console.error(
        "TELEGRAM: TELEGRAM_CHAT_ID missing"
      );

      return Response.json(
        {
          success: false,

          error:
            "TELEGRAM_CHAT_ID is missing.",
        },
        {
          status: 500,
        }
      );
    }

    // ==================================================
    // REMOVE DATA URL PREFIX
    // ==================================================

    let base64Image =
      image;

    let mimeType =
      "image/jpeg";

    if (
      base64Image.startsWith(
        "data:"
      )
    ) {
      const match =
        base64Image.match(
          /^data:(.*?);base64,(.*)$/
        );

      if (match) {
        mimeType =
          match[1];

        base64Image =
          match[2];
      }
    } else if (
      base64Image.includes(
        "base64,"
      )
    ) {
      base64Image =
        base64Image.split(
          "base64,"
        )[1];
    }

    if (!base64Image) {
      return Response.json(
        {
          success: false,

          error:
            "Invalid image data.",
        },
        {
          status: 400,
        }
      );
    }

    // ==================================================
    // CONVERT BASE64 TO BINARY
    // ==================================================

    const binaryString =
      Buffer.from(
        base64Image,
        "base64"
      );

    // ==================================================
    // TELEGRAM CAPTION
    // ==================================================

    const caption =
      `🚨 AI HOME SECURITY ALERT\n\n` +
      `📌 ${title}\n\n` +
      `${description}\n\n` +
      `🤖 Verified by Gemma 4 31B`;

    // ==================================================
    // SEND PHOTO
    // ==================================================

    const telegramUrl =
      `https://api.telegram.org/bot${botToken}/sendPhoto`;

    const form =
      new FormData();

    form.append(
      "chat_id",
      chatId
    );

    form.append(
      "caption",
      caption
    );

    const blob =
      new Blob(
        [binaryString],
        {
          type: mimeType,
        }
      );

    form.append(
      "photo",
      blob,
      "security-alert.jpg"
    );

    console.log(
      "TELEGRAM: Sending photo..."
    );

    const response =
      await fetch(
        telegramUrl,
        {
          method: "POST",

          body: form,
        }
      );

    const result =
      await response.json();

    console.log(
      "TELEGRAM HTTP STATUS:",
      response.status
    );

    console.log(
      "TELEGRAM RESPONSE:",
      result
    );

    // ==================================================
    // TELEGRAM FAILED
    // ==================================================

    if (
      !response.ok ||
      !result.ok
    ) {
      return Response.json(
        {
          success: false,

          error:
            result?.description ||
            "Telegram API rejected the request.",

          telegram:
            result,
        },
        {
          status: 502,
        }
      );
    }

    // ==================================================
    // SUCCESS
    // ==================================================

    console.log(
      "✅ TELEGRAM ALERT SENT"
    );

    console.log(
      "=============================="
    );

    return Response.json(
      {
        success: true,

        message:
          "Telegram alert sent successfully.",

        telegramMessageId:
          result?.result
            ?.message_id ||
          null,
      },
      {
        status: 200,
      }
    );
  } catch (error) {
    console.error(
      "TELEGRAM ERROR:",
      error
    );

    return Response.json(
      {
        success: false,

        error:
          error?.message ||
          "Telegram request failed.",
      },
      {
        status: 500,
      }
    );
  }
}