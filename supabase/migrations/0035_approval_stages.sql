-- Two approval stages at the very start, before pattern and raw material: QAP Approved, Drawing Approved.
-- Seq is below 'rejected' (5) on purpose: rework after a rejection does not ask for them again.
-- Safe to run more than once.
insert into stages (code, seq, label, owner, optional_for) values
  ('qap_approved',     3, 'QAP Approved',     'production', null),
  ('drawing_approved', 4, 'Drawing Approved', 'production', null)
on conflict (code) do update set seq = excluded.seq, label = excluded.label, owner = excluded.owner;
