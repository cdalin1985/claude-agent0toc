import React from 'react';
import { CheckCircle, ExternalLink, Mail, Send, Smartphone, Wallet } from 'lucide-react';
import { Button } from '../Button';
import {
  PAYMENT_METHODS,
  isPaymentMethodAvailable,
  paymentMethodUrl,
  type PaymentMethod,
  type PaymentMethodDefinition,
} from '../../lib/paymentMethods';

const PAYMENT_ICONS: Record<PaymentMethod, React.ComponentType<{ size?: number; className?: string }>> = {
  cash_envelope: Mail,
  paypal: Wallet,
  cash_app: Smartphone,
  venmo: Send,
};

export type PaymentSelectionStepProps = {
  paymentMethod: PaymentMethod | null;
  onSelectPaymentMethod: (method: PaymentMethod) => void;
  disputing: boolean;
  submitting: boolean;
  submitError: string;
  onBack: () => void;
  onSubmit: () => void;
};

export function PaymentSelectionStep({
  paymentMethod,
  onSelectPaymentMethod,
  disputing,
  submitting,
  submitError,
  onBack,
  onSubmit,
}: PaymentSelectionStepProps) {
  return (
    <>
      <h2 className="font-[Bebas_Neue] text-2xl text-[#E8E2D6] mb-2">Match Fee — $5</h2>
      <p className="text-[#9CA3AF] text-sm font-[Barlow] mb-5">
        How are you paying your $5 match fee?
      </p>
      <div className="space-y-3 mb-5">
        {PAYMENT_METHODS.map((method: PaymentMethodDefinition) => {
          const Icon = PAYMENT_ICONS[method.id];
          const selected = paymentMethod === method.id;
          const link = method.urlEnv ? paymentMethodUrl(method.id) : undefined;
          const available = isPaymentMethodAvailable(method);
          const helperText = method.urlEnv && !link
            ? 'Payment link not configured. Use cash envelope or ask an admin.'
            : method.helper;
          return (
            <div
              key={method.id}
              className={[
                'w-full rounded-xl border transition-all',
                selected
                  ? 'border-[#C62828] bg-[#C62828]/10'
                  : 'border-[#333] bg-[#252525]/50',
                !available ? 'opacity-55' : '',
              ].join(' ')}
            >
              <button
                type="button"
                disabled={!available}
                onClick={() => {
                  if (available) onSelectPaymentMethod(method.id);
                }}
                className={[
                  'w-full flex items-center gap-3 p-4 text-left',
                  !available ? 'cursor-not-allowed' : '',
                ].join(' ')}
              >
                <Icon size={22} className="text-[#9CA3AF] shrink-0" />
                <div className="flex-1 min-w-0">
                  <div className="font-[Barlow] font-semibold text-[#E8E2D6] text-sm">{method.label}</div>
                  <div className="text-[#9CA3AF] text-xs font-[Barlow] mt-0.5">{helperText}</div>
                </div>
                {selected && <CheckCircle size={20} className="text-[#EF4444]" />}
              </button>
              {link && (
                <div className="px-4 pb-3 pl-[50px] -mt-2">
                  <a
                    href={link}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 py-1 text-xs uppercase tracking-wider font-[Barlow] text-[#22C55E] underline decoration-dotted"
                  >
                    Open {method.label} <ExternalLink size={12} />
                  </a>
                </div>
              )}
            </div>
          );
        })}
      </div>
      {submitError && <p className="text-[#EF4444] text-xs font-[Barlow] mb-3">{submitError}</p>}
      <div className="flex gap-2">
        <Button variant="ghost" fullWidth onClick={onBack}>Back</Button>
        <Button
          variant="primary"
          fullWidth
          loading={submitting}
          disabled={!paymentMethod}
          onClick={onSubmit}
        >
          {disputing ? 'Send to an Admin' : 'Submit Result'}
        </Button>
      </div>
    </>
  );
}
