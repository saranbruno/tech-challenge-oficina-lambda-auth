export function createCustomerRepository({ database }) {
  return {
    async findByDocument(document) {
      const { rows } = await database.query('SELECT id, status FROM customers WHERE document = $1 LIMIT 1', [document]);

      if (rows.length === 0) {
        return null;
      }

      return { id: String(rows[0].id), status: rows[0].status };
    },
  };
}
