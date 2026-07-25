/**
 * Email: Premium payment failed / declined.
 */

export type PremiumPaymentFailedTemplateProps = {
  businessName: string;
  attempt: number;
  maxAttempts: number;
  downgraded?: boolean;
  origin?: string | null;
};

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function buildPremiumPaymentFailedEmail(props: PremiumPaymentFailedTemplateProps): {
  subject: string;
  html: string;
  text: string;
} {
  const name = escapeHtml(props.businessName.trim() || 'Your business');
  const plain = props.businessName.trim() || 'Your business';
  const origin = (props.origin || 'https://hanar.net').replace(/\/$/, '');
  const planUrl = `${origin}/business/plan`;

  if (props.downgraded) {
    const subject = 'Premium ended — payment unsuccessful';
    const html = `
<!DOCTYPE html>
<html><body style="font-family: system-ui, sans-serif; line-height: 1.5; color: #111;">
  <p>Hi,</p>
  <p>We could not charge Premium for <strong>${name}</strong> after ${props.maxAttempts} attempts. Your business was moved to the Free plan.</p>
  <p>You can resubscribe anytime from your plan page:</p>
  <p><a href="${planUrl}">${planUrl}</a></p>
  <p style="color:#666;font-size:12px;">This is an automated message from Hanar.</p>
</body></html>`.trim();
    const text = `We could not charge Premium for "${plain}" after ${props.maxAttempts} attempts. Your business was moved to Free.\n\nResubscribe: ${planUrl}\n`;
    return { subject, html, text };
  }

  const subject = `Premium payment failed (${props.attempt}/${props.maxAttempts})`;
  const html = `
<!DOCTYPE html>
<html><body style="font-family: system-ui, sans-serif; line-height: 1.5; color: #111;">
  <p>Hi,</p>
  <p>We could not process the Premium payment for <strong>${name}</strong> (attempt ${props.attempt} of ${props.maxAttempts}). This can happen if a card is declined or funds are unavailable.</p>
  <p>Please update your payment method soon. We will retry automatically. After ${props.maxAttempts} failed attempts, your business moves to Free.</p>
  <p><a href="${planUrl}">Update payment / manage plan</a></p>
  <p style="color:#666;font-size:12px;">This is an automated message from Hanar.</p>
</body></html>`.trim();
  const text = `Premium payment failed for "${plain}" (attempt ${props.attempt} of ${props.maxAttempts}).\n\nUpdate your payment method. We will retry automatically. After ${props.maxAttempts} failed attempts you move to Free.\n\n${planUrl}\n`;
  return { subject, html, text };
}
