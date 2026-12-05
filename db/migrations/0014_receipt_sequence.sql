-- Receipt numbers from a sequence: safe when two payments are taken at the same moment, and no table scan per payment.
create sequence if not exists receipt_no_seq;
select setval('receipt_no_seq', coalesce((select max(nullif(regexp_replace(receipt_no, '\D', '', 'g'), '')::bigint) from payments), 0) + 1, false);
