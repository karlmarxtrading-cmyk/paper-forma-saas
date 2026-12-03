<?php

// Logical read-only fingerprint shared by the disposable fixture and staging restore.
function paperformaMysqlSnapshot(PDO $pdo, string $database): array
{
    if ($pdo->query('SELECT DATABASE()')->fetchColumn() !== $database) {
        throw new RuntimeException('Unexpected fingerprint connection');
    }
    $quote = fn (string $name): string => '`'.str_replace('`', '``', $name).'`';
    $pdo->exec('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
    $pdo->beginTransaction();
    try {
        $tables = $pdo->query('SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = \'BASE TABLE\' ORDER BY TABLE_NAME')
            ->fetchAll(PDO::FETCH_COLUMN);
        $result = [];
        $ddlHashes = [];
        $metadata = function (string $sql, string $table) use ($pdo): array {
            $statement = $pdo->prepare($sql);
            $statement->execute([$table]);

            return $statement->fetchAll(PDO::FETCH_ASSOC);
        };
        foreach ($tables as $table) {
            $ddl = $pdo->query('SHOW CREATE TABLE '.$quote($table))->fetch(PDO::FETCH_NUM)[1];
            $ddl = str_replace('`'.$database.'`.', '`<schema>`.', $ddl);
            // mysqldump can make an inherited CHARACTER SET explicit in SHOW CREATE.
            // Compare actual metadata (including charset/collation), not that spelling.
            $schema = [
                'table' => $metadata('SELECT ENGINE, ROW_FORMAT, AUTO_INCREMENT, TABLE_COLLATION, CREATE_OPTIONS, TABLE_COMMENT FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?', $table),
                'columns' => $metadata('SELECT ORDINAL_POSITION, COLUMN_NAME, COLUMN_DEFAULT, IS_NULLABLE, DATA_TYPE, COLUMN_TYPE, CHARACTER_MAXIMUM_LENGTH, CHARACTER_SET_NAME, COLLATION_NAME, EXTRA, GENERATION_EXPRESSION FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? ORDER BY ORDINAL_POSITION', $table),
                'indexes' => $metadata('SELECT INDEX_NAME, NON_UNIQUE, SEQ_IN_INDEX, COLUMN_NAME, COLLATION, SUB_PART, NULLABLE, INDEX_TYPE, IS_VISIBLE, EXPRESSION FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? ORDER BY INDEX_NAME, SEQ_IN_INDEX', $table),
                'foreign_keys' => $metadata("SELECT k.CONSTRAINT_NAME, k.COLUMN_NAME, k.ORDINAL_POSITION, k.POSITION_IN_UNIQUE_CONSTRAINT, CASE WHEN k.REFERENCED_TABLE_SCHEMA = DATABASE() THEN '<schema>' ELSE k.REFERENCED_TABLE_SCHEMA END AS REFERENCED_SCHEMA, k.REFERENCED_TABLE_NAME, k.REFERENCED_COLUMN_NAME, r.UPDATE_RULE, r.DELETE_RULE FROM information_schema.KEY_COLUMN_USAGE k JOIN information_schema.REFERENTIAL_CONSTRAINTS r ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME WHERE k.TABLE_SCHEMA = DATABASE() AND k.TABLE_NAME = ? ORDER BY k.CONSTRAINT_NAME, k.ORDINAL_POSITION", $table),
                'checks' => $metadata('SELECT t.CONSTRAINT_NAME, t.ENFORCED, c.CHECK_CLAUSE FROM information_schema.TABLE_CONSTRAINTS t JOIN information_schema.CHECK_CONSTRAINTS c ON c.CONSTRAINT_SCHEMA = t.CONSTRAINT_SCHEMA AND c.CONSTRAINT_NAME = t.CONSTRAINT_NAME WHERE t.TABLE_SCHEMA = DATABASE() AND t.TABLE_NAME = ? ORDER BY t.CONSTRAINT_NAME', $table),
            ];
            $primary = $pdo->prepare('SELECT COLUMN_NAME FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND CONSTRAINT_NAME = \'PRIMARY\' ORDER BY ORDINAL_POSITION');
            $primary->execute([$table]);
            $order = $primary->fetchAll(PDO::FETCH_COLUMN);
            if ($order === []) {
                $order = $pdo->query('SHOW COLUMNS FROM '.$quote($table))->fetchAll(PDO::FETCH_COLUMN);
            }
            $rows = $pdo->query('SELECT * FROM '.$quote($table).' ORDER BY '.implode(',', array_map($quote, $order)));
            $hash = hash_init('sha256');
            $count = 0;
            while ($row = $rows->fetch(PDO::FETCH_ASSOC)) {
                foreach ($row as $column => $value) {
                    hash_update($hash, strlen($column).':'.$column.':');
                    hash_update($hash, $value === null ? 'N;' : 'V'.strlen((string) $value).':'.(string) $value.';');
                }
                hash_update($hash, "\n");
                $count++;
            }
            $result[$table] = ['rows' => $count, 'schema_sha256' => hash('sha256', json_encode($schema, JSON_THROW_ON_ERROR)), 'rows_sha256' => hash_final($hash)];
            $ddlHashes[$table] = hash('sha256', $ddl);
        }
        $pdo->commit();

        return ['tables' => $result, 'table_count' => count($result),
            'schema_method' => 'information_schema: table options, columns/defaults/charset/collation, indexes, foreign keys and checks',
            'informational_show_create_hashes' => $ddlHashes];
    } catch (Throwable $error) {
        $pdo->rollBack();
        throw $error;
    }
}
