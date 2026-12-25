// The door of this folder: messages that another program has signed.
export { isSignedBy, type KnownSigned, ofMessage, readSigned, secretNamedBy } from "./read-signed.ts";
export {
  MessageCodeFailed,
  type MessageContext,
  type MessageId,
  type TakenMessage,
  takeMessage,
  type WhyRefused,
} from "./receive-message.ts";
