-- 只影响速率、不影响是否发生的条件。
-- 有模型过程的反应写 'process:<过程>'，规则侧通过 process_rule 拿到同一份定义；
-- 只有规则、还没有过程模型的反应写 'rule:<规则>'。
-- model_ref 用台面 id，rule_ref 用规则库 id。
INSERT INTO process_rule (process_id,rule_id) VALUES
  ('peroxide','R07');

INSERT INTO rate_factor (subject,ordinal,kind,model_ref,rule_ref,role,factor,effect,tags) VALUES
  ('process:peroxide',1,'material','catalyst','mno2','accelerator',0.08,
   '没有二氧化锰时，过氧化氢在常温下缓慢分解，只看到少量气泡；加入二氧化锰后才迅速产生大量气泡。',
   '["bubbles"]'),
  ('rule:R28',1,'material','catalyst','mno2','accelerator',0.03,
   '没有二氧化锰时，氯酸钾要加热到更高温度才分解，速率慢得多。',
   '["bubbles"]'),
  ('rule:R29',1,'tool','warmer','alcohol_lamp','accelerator',0.08,
   '不加热时淀粉水解很慢，短时间内看不出变化。',
   '["no_change"]'),
  ('rule:R30',1,'tool','warmer','alcohol_lamp','accelerator',0.05,
   '不加热时皂化很慢，油层短时间内几乎不变。',
   '["no_change"]');
