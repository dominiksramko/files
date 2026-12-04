package migrations

import "database/sql"

func init() {
	Register(Migration{
		Version: "2026_12_04_083614",
		Name:    "add_storage_limit_to_users",
		// In bytes; 0: no limit.
		Up: func(tx *sql.Tx) error {
			_, err := tx.Exec(`ALTER TABLE users ADD COLUMN storage_limit INTEGER NOT NULL DEFAULT 0`)
			return err
		},
		Down: func(tx *sql.Tx) error {
			_, err := tx.Exec(`ALTER TABLE users DROP COLUMN storage_limit`)
			return err
		},
	})
}
