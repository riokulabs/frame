import { service } from "@unpublished/sdk";

interface Letter {
  /** With the same key, they send it once. */
  readonly key: string;
  readonly to: string;
  readonly text: string;
}

/** The company that sends our mail. */
export const mailing = service("mailing", () => ({
  async send({ key, ...letter }: Letter): Promise<void> {
    const answer = await fetch("https://mail.example.com/letters", {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": key },
      body: JSON.stringify(letter),
    });
    if (!answer.ok) {
      throw new Error(`The letter was not taken: ${answer.status}`);
    }
  },
}));
