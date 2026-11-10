// The signature check of a GitHub webhook delivery.
import { createHmac, timingSafeEqual } from "node:crypto";

/** Whether `signature` (`sha256=<hex>`) is the HMAC of `body` with the secret. Constant time. */
export const validSignature = (
    secret: string,
    body: string,
    signature: string
): boolean => {
    const expected = Buffer.from(
        `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`
    );

    const given = Buffer.from(signature);

    // Anyone can compute the HMAC of an empty secret.
    return (
        secret !== "" &&
        given.length === expected.length &&
        timingSafeEqual(given, expected)
    );
};
