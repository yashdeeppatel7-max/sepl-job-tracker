-- Petty cash: a limited role for staff who only use the Petty cash tab.
-- (A new enum value must be committed before it can be used, so it has its own file.)
alter type app_role add value if not exists 'petty_cash';
