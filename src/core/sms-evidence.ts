// These features describe combinations in message text. They never authorize blocking.
const delivery = /\b(?:parcel|package|courier|shipment|delivery|colis|paquete|entrega|pakket)\b|पार्सल|डिलीवरी|ಪಾರ್ಸೆಲ್|ವಿತರಣೆ/iu;
const deliveryProblem = /\b(?:failed|missed|held|returned|incomplete|incorrect|undeliverable|reschedule|redelivery|re-delivery|customs|postage|fee|address)\b|पता|शुल्क|ವಿಳಾಸ|ಶುಲ್ಕ/iu;
const service = /\b(?:bank|account|card|kyc|banking|wallet|cuenta|compte|banco|rekening)\b|खाता|बैंक|केवाईसी|ಖಾತೆ|ಬ್ಯಾಂಕ್/iu;
const restriction = /\b(?:restricted|disabled|suspended|locked|blocked|deactivat\w*|expir\w*|unauthori[sz]ed|unrecognized|unrecognised|unusual|fraud alert)\b|बंद|ब्लॉक|ನಿರ್ಬಂಧ/iu;
const obligation = /\b(?:toll|tax|parking|fine|utility bill|electricity bill)\b|चालान|ಬಿಲ್/iu;
const paymentDemand = /\b(?:unpaid|overdue|outstanding|past due|penalty|pay now|pay immediately)\b|बकाया|ಬಾಕಿ/iu;

// A scheme-less address is only a cue. This code does not guess which URL a user would open.
const bareDestination = /(?<![\p{L}\p{N}.@_/-])(?:www\.[a-z0-9-]+\.[a-z]{2,}|[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}\/[a-z0-9?%_-])/iu;

export function smsLureEvidence(text: string, hasDestination: boolean, allDestinationsMatchBrand: boolean) {
  const hasBareDestination=bareDestination.test(text);
  if (!hasBareDestination && (allDestinationsMatchBrand || !hasDestination)) return [];
  const reasons: {code:string;detail:string}[] = [];
  if (delivery.test(text) && deliveryProblem.test(text)) {
    reasons.push({code:'sms_delivery_lure',detail:'The SMS combines a delivery issue with a link. Check the order through the retailer or carrier directly.'});
  }
  if (service.test(text) && restriction.test(text)) {
    reasons.push({code:'sms_account_lure',detail:'The SMS claims an account or service problem and supplies a link. Check directly through the service.'});
  }
  if (obligation.test(text) && paymentDemand.test(text)) {
    reasons.push({code:'sms_payment_lure',detail:'The SMS links a claimed overdue charge or penalty to a destination. Check the charge through the official service.'});
  }
  return reasons;
}
