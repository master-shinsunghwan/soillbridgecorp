-- General catalogue fields shared by all warehouses for one SKU.
CREATE TABLE IF NOT EXISTS erp.item_profile (
    id uuid PRIMARY KEY REFERENCES erp.action,
    sku_id uuid NOT NULL REFERENCES erp.sku,
    revision integer NOT NULL CHECK(revision>0),
    alias text NOT NULL CHECK(char_length(alias)<=80),
    brand text NOT NULL CHECK(char_length(brand)<=80),
    quantity integer CHECK(quantity BETWEEN 1 AND 99999999),
    purchase_price bigint CHECK(purchase_price BETWEEN 0 AND 999999999999),
    UNIQUE(sku_id,revision)
);
