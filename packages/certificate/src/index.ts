export { issue, NotPassing } from "./issue.js";

export { FakeSigner, type FakeBundle } from "./fake-signer.js";

export {
  DigestMismatch,
  InvalidSignature,
  NoTlogEntry,
  SubjectMismatch,
  verify,
  WrongIdentity,
  type VerifyError,
  type VerifyOptions,
} from "./verify.js";

export { signCertificate, type SignedCertificate } from "./sign-certificate.js";

export {
  CERTIFICATE_PAYLOAD_TYPE,
  Signer,
  SigningFailed,
  type DsseBundle,
} from "./signer.js";
