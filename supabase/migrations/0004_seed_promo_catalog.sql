INSERT INTO public.promo_catalog (
  promo_code,
  agent_code,
  display_name,
  price_centavos,
  credits_granted,
  validity_hours,
  is_active
) VALUES
  ('AiAccountant50', 'accountant', 'AiAccountant50 (₱50 / 24h · 60 Credits)', 5000, 60, 24, TRUE),
  ('AiSocMed50',     'socmed',     'AiSocMed50 (₱50 / 24h · 60 Credits)',     5000, 60, 24, TRUE),
  ('AiPayroll50',    'payroll',    'AiPayroll50 (₱50 / 24h · 60 Credits)',    5000, 60, 24, TRUE)
ON CONFLICT (promo_code) DO UPDATE SET
  agent_code = EXCLUDED.agent_code,
  display_name = EXCLUDED.display_name,
  price_centavos = EXCLUDED.price_centavos,
  credits_granted = EXCLUDED.credits_granted,
  validity_hours = EXCLUDED.validity_hours,
  is_active = EXCLUDED.is_active;
