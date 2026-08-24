import { GoogleGenAI } from "@google/genai";

const MODEL = "gemma-4-31b-it";

function extractFinalText(response) {
  const candidates =
    response?.candidates || [];

  if (!candidates.length) {
    return "";
  }

  let finalText = "";

  for (const candidate of candidates) {
    const parts =
      candidate?.content?.parts || [];

    for (const part of parts) {
      if (
        part?.thought === true
      ) {
        continue;
      }

      if (
        typeof part?.text === "string" &&
        part.text.trim()
      ) {
        finalText +=
          part.text + " ";
      }
    }
  }

  return finalText.trim();
}

function parseSecurityResult(text) {
  if (!text) {
    return null;
  }

  let clean = text
    .replace(/```/g, "")
    .replace(/\r/g, " ")
    .replace(/\n/g, " ")
    .trim();

  console.log(
    "GEMMA CLEAN TEXT:",
    clean
  );

  /*
    Expected:

    YES|Bike interaction|Person is touching the bike.|0.92

    OR

    NO|Normal activity|Person is near the bike but not touching it.|0.94
  */

  const match = clean.match(
    /\b(YES|NO)\s*\|\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|\s*(0(?:\.\d+)?|1(?:\.0+)?)\b/i
  );

  if (!match) {
    return null;
  }

  const answer =
    match[1].toUpperCase();

  const title =
    match[2].trim();

  const description =
    match[3].trim();

  let confidence =
    Number(match[4]);

  if (
    Number.isNaN(confidence)
  ) {
    confidence = 0;
  }

  confidence = Math.max(
    0,
    Math.min(1, confidence)
  );

  return {
    event:
      answer === "YES",

    title:
      title ||
      (
        answer === "YES"
          ? "Security event"
          : "Normal activity"
      ),

    description:
      description ||
      (
        answer === "YES"
          ? "A security event was detected."
          : "No security event was detected."
      ),

    confidence,
  };
}

function createPrompt(
  eventType,
  trackSeconds
) {
  if (
    eventType === "bike"
  ) {
    return `
You are a home security camera verifier.

A person has been tracked inside the motorcycle/bike zone for ${trackSeconds} seconds.

IMPORTANT:
YOLO tracking only tells us that the person remained near the bike.
You must independently inspect the IMAGE.

Return YES ONLY if the image clearly shows the person physically interacting with the motorcycle/bike.

Examples of YES:
- hand touching the bike
- hand grabbing the bike
- person unlocking the bike
- person manipulating the handlebar
- person opening/removing/manipulating something on the bike
- person clearly handling the motorcycle

Return NO if:
- person is only standing near the bike
- person is walking past
- person is looking at the bike
- person is standing in the zone
- bike is visible but no physical contact is visible
- image is too blurry to determine contact
- there is not enough evidence

DO NOT assume touching just because the person is close to the bike.

Return exactly ONE line:

YES|Bike interaction|Short description|confidence

OR

NO|Normal activity|Short description|confidence

Confidence must be between 0 and 1.
Do not provide analysis.
Do not provide reasoning.
Do not use JSON.
`;
  }

  return `
You are a home security camera verifier.

A person has been tracked inside the main gate zone for ${trackSeconds} seconds.

IMPORTANT:
YOLO tracking tells us that the person stayed inside the configured gate zone.
You must independently inspect the IMAGE.

Return YES if the image clearly shows the person at or immediately around the main entrance/gate.

YES examples:
- person standing at the main gate
- person waiting at the entrance
- person interacting with the gate
- person approaching the gate
- person leaving through the gate
- person clearly loitering at the entrance

Return NO if:
- person is elsewhere
- person is far from the gate
- person is inside a room
- gate location cannot be determined
- image is too unclear

Return exactly ONE line:

YES|Gate activity|Short description|confidence

OR

NO|Normal activity|Short description|confidence

Confidence must be between 0 and 1.
Do not provide analysis.
Do not provide reasoning.
Do not use JSON.
`;
}

async function callGemma(
  ai,
  base64Image,
  eventType,
  trackSeconds
) {
  const prompt =
    createPrompt(
      eventType,
      trackSeconds
    );

  console.log(
    "GEMMA: Calling",
    MODEL
  );

  const response =
    await ai.models.generateContent({
      model: MODEL,

      contents: [
        {
          role: "user",

          parts: [
            {
              text: prompt,
            },

            {
              inlineData: {
                mimeType:
                  "image/jpeg",

                data:
                  base64Image,
              },
            },
          ],
        },
      ],

      config: {
        temperature: 0.1,

        topP: 0.8,

        maxOutputTokens: 512,
      },
    });

  const candidate =
    response?.candidates?.[0];

  console.log(
    "GEMMA FINISH:",
    candidate?.finishReason
  );

  console.log(
    "GEMMA THOUGHT TOKENS:",
    response?.usageMetadata
      ?.thoughtsTokenCount
  );

  console.log(
    "GEMMA CANDIDATE TOKENS:",
    response?.usageMetadata
      ?.candidatesTokenCount
  );

  const parts =
    candidate?.content?.parts ||
    [];

  console.log(
    "GEMMA PARTS:",
    parts.map(
      (part) => ({
        thought:
          part?.thought === true,

        text:
          typeof part?.text ===
          "string"
            ? part.text
            : "",
      })
    )
  );

  const finalText =
    extractFinalText(
      response
    );

  console.log(
    "GEMMA FINAL TEXT:",
    finalText
  );

  return {
    response,
    finalText,
  };
}

export async function POST(
  request
) {
  console.log(
    "=============================="
  );

  console.log(
    "GEMMA: Analysis request received"
  );

  try {
    const body =
      await request.json();

    const image =
      body?.image;

    const eventType =
      body?.eventType ||
      "gate";

    const trackSeconds =
      Number(
        body?.trackSeconds
      ) || 30;

    if (!image) {
      return Response.json(
        {
          event: false,

          title:
            "No image",

          description:
            "No camera image was received.",

          confidence: 0,

          error:
            "NO_IMAGE",
        },
        {
          status: 400,
        }
      );
    }

    console.log(
      "Event type:",
      eventType
    );

    console.log(
      "Tracking seconds:",
      trackSeconds
    );

    let base64Image =
      image;

    if (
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
      throw new Error(
        "Invalid base64 image"
      );
    }

    console.log(
      "Image size:",
      base64Image.length
    );

    const apiKey =
      process.env
        .GEMINI_API_KEY;

    if (!apiKey) {
      throw new Error(
        "GEMINI_API_KEY is missing"
      );
    }

    const ai =
      new GoogleGenAI({
        apiKey,
      });

    // ==================================================
    // FIRST GEMMA ATTEMPT
    // ==================================================

    let result =
      await callGemma(
        ai,
        base64Image,
        eventType,
        trackSeconds
      );

    let parsed =
      parseSecurityResult(
        result.finalText
      );

    // ==================================================
    // RETRY IF GEMMA FAILED TO PRODUCE FINAL ANSWER
    // ==================================================

    if (!parsed) {
      console.log(
        "GEMMA: First response could not be parsed."
      );

      console.log(
        "GEMMA: Retrying once..."
      );

      result =
        await callGemma(
          ai,
          base64Image,
          eventType,
          trackSeconds
        );

      parsed =
        parseSecurityResult(
          result.finalText
        );
    }

    // ==================================================
    // STILL FAILED
    // ==================================================

    if (!parsed) {
      console.error(
        "GEMMA: Could not obtain valid final answer."
      );

      return Response.json(
        {
          event: false,

          title:
            "Gemma verification failed",

          description:
            "Gemma did not return a readable final security decision.",

          confidence: 0,

          error:
            "GEMMA_INVALID_RESPONSE",
        },
        {
          status: 200,
        }
      );
    }

    // ==================================================
    // FINAL RESULT
    // ==================================================

    const finalResult = {
      ...parsed,

      eventType,

      trackSeconds,
    };

    console.log(
      "=============================="
    );

    console.log(
      "GEMMA FINAL RESULT:"
    );

    console.log(
      finalResult
    );

    console.log(
      "=============================="
    );

    return Response.json(
      finalResult,
      {
        status: 200,
      }
    );
  } catch (error) {
    console.error(
      "GEMMA ERROR:",
      error
    );

    return Response.json(
      {
        event: false,

        title:
          "Gemma error",

        description:
          error?.message ||
          "Gemma analysis failed.",

        confidence: 0,

        error:
          error?.message ||
          "UNKNOWN_GEMMA_ERROR",
      },
      {
        status: 500,
      }
    );
  }
}