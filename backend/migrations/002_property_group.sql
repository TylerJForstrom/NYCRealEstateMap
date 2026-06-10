-- Coarse property grouping derived from DOF building class category codes,
-- used for clean filter UI. Raw category is preserved on the row.

ALTER TABLE properties ADD COLUMN property_group text;

CREATE INDEX properties_group_idx ON properties (property_group);
