create index if not exists tron_transfers_transaction_id
  on tron_transfers (transaction_id);

create index if not exists tron_transfers_transaction_id_lower
  on tron_transfers (lower(transaction_id));

create index if not exists tron_transfers_to_address_time
  on tron_transfers (to_address, block_timestamp desc);
