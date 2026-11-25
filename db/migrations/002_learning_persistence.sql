CREATE TABLE IF NOT EXISTS practice_exercises (
  id CHAR(36) NOT NULL,
  created_by BIGINT UNSIGNED NULL,
  title VARCHAR(255) NOT NULL,
  description TEXT NOT NULL,
  language VARCHAR(80) NOT NULL,
  topic VARCHAR(120) NOT NULL,
  difficulty ENUM('easy','medium','hard') NOT NULL DEFAULT 'medium',
  estimated_minutes SMALLINT UNSIGNED NOT NULL DEFAULT 10,
  prompt TEXT NOT NULL,
  starter_code MEDIUMTEXT NULL,
  success_criteria_json JSON NULL,
  source ENUM('seed','ai','user') NOT NULL DEFAULT 'seed',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY idx_practice_exercises_active (is_active, language, topic),
  CONSTRAINT fk_practice_exercises_creator FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS practice_attempts (
  id CHAR(36) NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  exercise_id CHAR(36) NOT NULL,
  session_id CHAR(36) NULL,
  status ENUM('started','submitted','completed','abandoned') NOT NULL DEFAULT 'started',
  source_code MEDIUMTEXT NULL,
  answer_text TEXT NULL,
  feedback_json JSON NULL,
  score DECIMAL(5,2) NULL,
  hints_used SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  started_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  submitted_at DATETIME(3) NULL,
  completed_at DATETIME(3) NULL,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY idx_practice_attempts_user_updated (user_id, updated_at),
  KEY idx_practice_attempts_exercise (exercise_id, user_id),
  CONSTRAINT fk_practice_attempts_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_practice_attempts_exercise FOREIGN KEY (exercise_id) REFERENCES practice_exercises(id) ON DELETE CASCADE,
  CONSTRAINT fk_practice_attempts_session FOREIGN KEY (session_id) REFERENCES learning_sessions(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS concept_catalog (
  id CHAR(36) NOT NULL,
  concept_key VARCHAR(120) NOT NULL,
  title VARCHAR(160) NOT NULL,
  description TEXT NOT NULL,
  language VARCHAR(80) NOT NULL,
  topic VARCHAR(120) NOT NULL,
  quote TEXT NULL,
  sort_order SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  PRIMARY KEY (id),
  UNIQUE KEY uq_concept_catalog_key (concept_key),
  KEY idx_concept_catalog_active (is_active, sort_order)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS learner_concepts (
  user_id BIGINT UNSIGNED NOT NULL,
  concept_id CHAR(36) NOT NULL,
  proficiency_score DECIMAL(5,2) NOT NULL DEFAULT 0,
  confidence_score DECIMAL(5,2) NOT NULL DEFAULT 0,
  evidence_count INT UNSIGNED NOT NULL DEFAULT 0,
  status ENUM('new','growing','stretching','solid') NOT NULL DEFAULT 'new',
  last_seen_at DATETIME(3) NULL,
  PRIMARY KEY (user_id, concept_id),
  CONSTRAINT fk_learner_concepts_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_learner_concepts_concept FOREIGN KEY (concept_id) REFERENCES concept_catalog(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS learner_recommendations (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id BIGINT UNSIGNED NOT NULL,
  exercise_id CHAR(36) NOT NULL,
  reason VARCHAR(255) NOT NULL,
  score DECIMAL(8,3) NOT NULL DEFAULT 0,
  status ENUM('recommended','started','dismissed','completed') NOT NULL DEFAULT 'recommended',
  generated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  expires_at DATETIME(3) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_learner_recommendation (user_id, exercise_id),
  KEY idx_recommendations_user_score (user_id, status, score),
  CONSTRAINT fk_recommendations_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_recommendations_exercise FOREIGN KEY (exercise_id) REFERENCES practice_exercises(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS learner_dashboard_metrics (
  user_id BIGINT UNSIGNED NOT NULL,
  cycle_start DATE NOT NULL,
  cycle_end DATE NOT NULL,
  sessions_completed INT UNSIGNED NOT NULL DEFAULT 0,
  sessions_started INT UNSIGNED NOT NULL DEFAULT 0,
  concept_confidence DECIMAL(5,2) NOT NULL DEFAULT 0,
  cycle_progress DECIMAL(5,2) NOT NULL DEFAULT 0,
  streak_days INT UNSIGNED NOT NULL DEFAULT 0,
  best_streak_days INT UNSIGNED NOT NULL DEFAULT 0,
  current_thread_topic VARCHAR(120) NULL,
  current_thread_progress DECIMAL(5,2) NOT NULL DEFAULT 0,
  current_thread_total SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (user_id),
  CONSTRAINT fk_dashboard_metrics_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO practice_exercises (id, title, description, language, topic, difficulty, estimated_minutes, prompt, starter_code, success_criteria_json, source)
VALUES
('10000000-0000-4000-8000-000000000001','Sequence the callbacks','Trace three async operations and explain what order their logs appear in.','JavaScript','Async','medium',10,'Given three asynchronous operations, predict the order of the logs and explain why each callback runs when it does.','const first = () => Promise.resolve("first");\nconst second = () => Promise.resolve("second");\n\nasync function run() {\n  // Make the order explicit.\n}','["Predict the log order before running code","Explain the promise boundary","Use await or chaining intentionally"]','seed'),
('10000000-0000-4000-8000-000000000002','Map the transformation','Turn a list of API responses into a clean set of display labels.','JavaScript','Arrays','easy',8,'Transform an array of response objects into display labels while keeping the data shape clear.','const responses = [{ name: "Ada", active: true }, { name: "Lin", active: false }];\n\nconst labels = [];','["Preserve the input array","Map each item to a label","Explain the output shape"]','seed'),
('10000000-0000-4000-8000-000000000003','Design the retry loop','Choose a backoff strategy for a flaky network request and defend the trade-off.','JavaScript','Errors','hard',20,'Design a bounded retry loop for a flaky request. Explain the stop condition, delay strategy, and failure behavior.','async function requestWithRetry(request, maxAttempts = 3) {\n  // Add a bounded retry policy.\n}','["Bound the number of attempts","Separate retryable from final errors","Defend the backoff trade-off"]','seed'),
('10000000-0000-4000-8000-000000000004','Name the data shape','Describe the data shape at each step of a transformation pipeline.','Python','Data structures','medium',12,'Write a short explanation of the input, intermediate, and output shapes in a small transformation.','records = [{"name": "Ada", "scores": [8, 9]}]\n\n# Describe each shape before transforming it.','["Name each data shape","Identify the transformation","Explain one edge case"]','seed')
ON DUPLICATE KEY UPDATE title=VALUES(title), description=VALUES(description), prompt=VALUES(prompt), starter_code=VALUES(starter_code), success_criteria_json=VALUES(success_criteria_json), updated_at=CURRENT_TIMESTAMP(3);

INSERT INTO concept_catalog (id, concept_key, title, description, language, topic, quote, sort_order)
VALUES
('20000000-0000-4000-8000-000000000001','promises-async-flow','Promises & async flow','Distinguish a value from the operation that will eventually produce it.','JavaScript','Async','A promise is not the result. It is a receipt for a result that may arrive later.',1),
('20000000-0000-4000-8000-000000000002','array-transformations','Array transformations','Make data shape changes visible when mapping, filtering, or reducing collections.','JavaScript','Arrays','Name the shape before you change the shape.',2),
('20000000-0000-4000-8000-000000000003','data-shape-types','Data shape & types','Track the type and structure of values as they move through a program.','Python','Data structures','Clear data shape makes the next operation easier to choose.',3),
('20000000-0000-4000-8000-000000000004','error-boundaries','Error boundaries','Separate expected recovery from failures that should surface immediately.','JavaScript','Errors','A good failure path is part of the happy path.',4)
ON DUPLICATE KEY UPDATE title=VALUES(title), description=VALUES(description), quote=VALUES(quote), sort_order=VALUES(sort_order);
