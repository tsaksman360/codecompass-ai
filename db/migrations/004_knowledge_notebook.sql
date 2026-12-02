ALTER TABLE learner_profiles
  ADD COLUMN knowledge_capture_enabled BOOLEAN NOT NULL DEFAULT TRUE;

CREATE TABLE knowledge_entries (
  id CHAR(36) NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  source_session_id CHAR(36) NULL,
  source_message_id BIGINT UNSIGNED NULL,
  source_context_json JSON NULL,
  title VARCHAR(255) NOT NULL,
  category VARCHAR(80) NOT NULL,
  language VARCHAR(80) NULL,
  summary VARCHAR(1000) NOT NULL,
  explanation TEXT NOT NULL,
  code_example MEDIUMTEXT NULL,
  application TEXT NULL,
  canonical_key VARCHAR(255) NULL,
  content_hash CHAR(64) NOT NULL,
  status ENUM('active','archived') NOT NULL DEFAULT 'active',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY idx_knowledge_user_created (user_id, status, created_at),
  KEY idx_knowledge_user_category (user_id, category, status),
  KEY idx_knowledge_user_language (user_id, language, status),
  KEY idx_knowledge_user_hash (user_id, content_hash),
  KEY idx_knowledge_source_session (source_session_id),
  CONSTRAINT fk_knowledge_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_knowledge_source_session FOREIGN KEY (source_session_id) REFERENCES learning_sessions(id) ON DELETE SET NULL,
  CONSTRAINT fk_knowledge_source_message FOREIGN KEY (source_message_id) REFERENCES session_messages(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE knowledge_capture_jobs (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id BIGINT UNSIGNED NOT NULL,
  session_id CHAR(36) NOT NULL,
  mentor_message_id BIGINT UNSIGNED NOT NULL,
  payload_json JSON NOT NULL,
  status ENUM('queued','processing','succeeded','failed') NOT NULL DEFAULT 'queued',
  attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
  next_attempt_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  last_error_code VARCHAR(120) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY idx_knowledge_jobs_ready (status, next_attempt_at),
  KEY idx_knowledge_jobs_user_created (user_id, created_at),
  CONSTRAINT fk_knowledge_job_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_knowledge_job_session FOREIGN KEY (session_id) REFERENCES learning_sessions(id) ON DELETE CASCADE,
  CONSTRAINT fk_knowledge_job_message FOREIGN KEY (mentor_message_id) REFERENCES session_messages(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
