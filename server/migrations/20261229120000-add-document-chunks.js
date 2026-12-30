"use strict";

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.query("CREATE EXTENSION IF NOT EXISTS vector;");

    await queryInterface.sequelize.query(`
      CREATE TABLE IF NOT EXISTS document_chunks (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "documentId" uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
        "teamId" uuid NOT NULL,
        "chunkIndex" integer NOT NULL,
        content text NOT NULL,
        heading character varying(255),
        "contentHash" character varying(64) NOT NULL,
        embedding vector(1024) NOT NULL,
        "createdAt" timestamp with time zone NOT NULL DEFAULT now(),
        "updatedAt" timestamp with time zone NOT NULL DEFAULT now()
      );
    `);

    await queryInterface.sequelize.query(
      'CREATE INDEX IF NOT EXISTS document_chunks_document_id_idx ON document_chunks ("documentId");'
    );
    await queryInterface.sequelize.query(
      'CREATE INDEX IF NOT EXISTS document_chunks_team_id_idx ON document_chunks ("teamId");'
    );
    await queryInterface.sequelize.query(
      'CREATE UNIQUE INDEX IF NOT EXISTS document_chunks_document_chunk_idx ON document_chunks ("documentId", "chunkIndex");'
    );
    await queryInterface.sequelize.query(
      "CREATE INDEX IF NOT EXISTS document_chunks_embedding_hnsw_idx ON document_chunks USING hnsw (embedding vector_cosine_ops);"
    );
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query("DROP TABLE IF EXISTS document_chunks;");
  },
};
