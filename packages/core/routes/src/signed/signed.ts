// The door of this folder: messages that another program has signed.
export {
  isSignedBy,
  type KnownSigned,
  ofMessage,
  readSigned,
  secretKey,
  secretNamedBy,
  settingNamedBy,
} from "./read-signed.ts";
export {
  MessageCodeFailed,
  type MessageContext,
  type MessageId,
  type TakenMessage,
  takeMessage,
  type WhyNotSigned,
} from "./receive-message.ts";
export { signedHeaders } from "./sign-message.ts";
