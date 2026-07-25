/**
 * Email: Premium payment succeeded (renew or recover after failed charge).
 */

export type PremiumPaymentSucceededTemplateProps = {
  businessName: string;
  /** True when this payment cleared a prior failed/declined state */
  recovered?: boolean;
  planExpiresAt?: string | null;
  origin?: string | null;
};

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function buildPremiumPaymentSucceededEmail(props: PremiumPaymentSucceededTemplateProps): {
  subject: string;
  html: string;
  text: string;
} {
  const name = escapeHtml(props.businessName.trim() || 'Your business');
  const plain = props.businessName.trim() || 'Your business';
  const origin = (props.origin || 'https://hanar.net').replace(/\/$/, '');
  const dashUrl = `${origin}/business-dashboard`;
  const expiresLabel = props.planExpiresAt
    ? new Date(props.planExpiresAt).toLocaleDateString(undefined, {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
      })
    : null;

  const subject = props.recovered
    ? 'Premium payment successful — you are resubscribed'
    : 'Premium payment received';

  const lead = props.recovered
    ? `Your Premium payment for <strong>${name}</strong> succeeded. Your subscription is active again.`
    : `We received your Premium payment for <strong>${name}</strong>. Your subscription is active.`;
  const leadText = props.recovered
    ? `Your Premium payment for "${plain}" succeeded. Your subscription is active again.`
    : `We received your Premium payment for "${plain}". Your subscription is active.`;

  const expiresHtml = expiresLabel
    ? `<p>Your current Premium period is active through <strong>${escapeHtml(expiresLabel)}</strong>.</p>`
    : '';
  const expiresText = expiresLabel ? `\nCurrent period through ${expiresLabel}.\n` : '';

  const html = `
<!DOCTYPE html>
<html><body style="font-family: system-ui, sans-serif; line-height: 1.5; color: #111;">
  <p>Hi,</p>
  <p>${lead}</p>
  ${expiresHtml}
  <p><a href="${dashUrl}">Open your business dashboard</a></p>
  <p style="color:#666;font-size:12px;">This is an automated message from Hanar.</p>
</body></html>`.trim();

  const text = `${leadText}${expiresText}\nDashboard: ${dashUrl}\n`;
  return { subject, html, text };
}
