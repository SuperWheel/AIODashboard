package aio.spike;
import android.app.*; import android.content.*; import android.graphics.*; import android.os.*; import android.system.*; import android.text.InputType; import android.util.Log; import android.view.*; import android.widget.*;
import java.io.*; import java.lang.Process; import java.text.SimpleDateFormat; import java.util.*; import java.util.concurrent.*; import org.json.*;
/** 011 切片 0 的真机验证版。报告里只有机型、耗时和内存，没有 key 和对话内容。 */
public class Main extends Activity {
  final ExecutorService io = Executors.newSingleThreadExecutor(); final Handler ui = new Handler(Looper.getMainLooper());
  final StringBuilder report = new StringBuilder(); TextView log, chat; EditText key, msg; final List<Button> buttons = new ArrayList<>();
  File root, home; String node; volatile Engine e; Process fake; volatile String tools = ""; volatile int fakeMessages; int port; volatile String fault = ""; boolean real; String usedKey;
  volatile int texts, drafts; volatile long lastText, maxGap, firstText; volatile int step = -1; volatile String stepText = "", doneText = "", draftText = "";
  volatile Future<?> bg; volatile long leftAt; volatile boolean ready; volatile String bgResult;

  @Override public void onCreate(Bundle b) { super.onCreate(b); try { root = getFilesDir().getCanonicalFile(); } catch (IOException x) { root = getFilesDir(); } home = new File(root, "home"); node = getApplicationInfo().nativeLibraryDir + "/libnode_exec.so";
    LinearLayout v = new LinearLayout(this); v.setOrientation(LinearLayout.VERTICAL); int d = (int) (16 * getResources().getDisplayMetrics().density); v.setPadding(d, d, d, d);
    text(v, "助手真机测试", 22); text(v, "第 1 步：点「离线自检」，不用填 key，约半分钟。\n第 2 步：自检通过后锁屏或切到别的应用，等 1 分钟再回来。\n第 3 步（可选）：填 DeepSeek key，发一句话试真实效果。key 只留在内存里，关掉就没了。\n最后点「复制报告」发回来。", 14);
    button(v, "离线自检", () -> io.execute(this::selfCheck)); log = text(v, "", 13); log.setTypeface(Typeface.MONOSPACE);
    key = edit(v, "DeepSeek API key", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD); key.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO); key.setSaveEnabled(false);
    msg = edit(v, "说点要做的事", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE); msg.setText("明天下午三点跟导师开会，开会前把开题报告改完，另外周五上午去体检"); msg.setSaveEnabled(false);
    button(v, "发给真实模型", () -> { String k = key.getText().toString().trim(), m = msg.getText().toString().trim(); if (k.isEmpty() || m.isEmpty()) { say("先填 key 和内容"); return; } io.execute(() -> realTurn(k, m)); });
    chat = text(v, "", 15);
    button(v, "复制报告", () -> { ((ClipboardManager) getSystemService(CLIPBOARD_SERVICE)).setPrimaryClip(ClipData.newPlainText("report", report)); Toast.makeText(this, "已复制", Toast.LENGTH_SHORT).show(); });
    ScrollView s = new ScrollView(this); s.setFitsSystemWindows(true); s.addView(v); setContentView(s);
    note(Build.MANUFACTURER + " " + Build.MODEL + " · Android " + Build.VERSION.RELEASE + " (API " + Build.VERSION.SDK_INT + ") · 页 " + Os.sysconf(OsConstants._SC_PAGESIZE) / 1024 + " KB · 内存 " + ram() + " GB · " + Build.DISPLAY);
    if (getIntent().getBooleanExtra("auto", false)) io.execute(this::selfCheck); }
  TextView text(ViewGroup p, String s, int sp) { TextView t = new TextView(this); t.setText(s); t.setTextSize(sp); t.setTextIsSelectable(sp < 20); t.setPadding(0, 12, 0, 12); p.addView(t); return t; }
  EditText edit(ViewGroup p, String hint, int type) { EditText t = new EditText(this); t.setHint(hint); t.setInputType(type); p.addView(t); return t; }
  void button(ViewGroup p, String s, Runnable r) { Button b = new Button(this); b.setText(s); b.setOnClickListener(x -> r.run()); p.addView(b); buttons.add(b); }
  long ram() { ActivityManager.MemoryInfo m = new ActivityManager.MemoryInfo(); getSystemService(ActivityManager.class).getMemoryInfo(m); return Math.round(m.totalMem / 1e9); }
  /** InputStream.readAllBytes 要 API 33，这里自己读。 */
  static byte[] read(InputStream i) throws IOException { ByteArrayOutputStream o = new ByteArrayOutputStream(); byte[] b = new byte[8192]; int k; while ((k = i.read(b)) > 0) o.write(b, 0, k); return o.toByteArray(); }
  void say(String s) { ui.post(() -> { log.append(s + "\n"); }); Log.i("AIOSPIKE", s); }
  void note(String s) { synchronized (report) { report.append(s).append('\n'); } say(s); }
  static long ms(long t) { return (System.nanoTime() - t) / 1000000; }
  static JSONObject o(Object... kv) throws JSONException { JSONObject j = new JSONObject(); for (int i = 0; i < kv.length; i += 2) j.put((String) kv[i], kv[i + 1]); return j; }

  void unpack() throws Exception { File mark = new File(root, "unpacked"); String want; try (InputStream i = getAssets().open("version")) { want = new String(read(i)).trim(); }
    if (mark.exists()) try (FileInputStream i = new FileInputStream(mark)) { if (new String(read(i)).equals(want)) return; }
    long t = System.nanoTime(); mark.delete(); File tmp = new File(root, "rt.tmp"), rt = new File(root, "rt"); del(tmp); tmp.mkdirs();
    for (String a : new String[]{"app.tar", "lib.tar"}) { File f = new File(root, a); try (InputStream i = getAssets().open(a); OutputStream w = new FileOutputStream(f)) { byte[] b = new byte[1 << 20]; int k; while ((k = i.read(b)) > 0) w.write(b, 0, k); }
      Process p = new ProcessBuilder("/system/bin/tar", "xf", f.getPath(), "-C", tmp.getPath()).redirectErrorStream(true).start(); String out = new String(read(p.getInputStream())); if (p.waitFor() != 0) throw new IOException("解包失败 " + out); f.delete(); }
    del(rt); if (!tmp.renameTo(rt)) throw new IOException("切换目录失败"); try (FileOutputStream w = new FileOutputStream(mark)) { w.write(want.getBytes()); } note("首次解包 " + ms(t) + " ms"); }
  void del(File f) { File[] c = f.listFiles(); if (c != null) for (File x : c) if (!java.nio.file.Files.isSymbolicLink(x.toPath())) del(x); else x.delete(); f.delete(); }
  Map<String, String> env(String k) { Map<String, String> m = new HashMap<>(); m.put("LD_LIBRARY_PATH", root + "/rt/rtlib"); m.put("HOME", home.getPath()); m.put("TMPDIR", home.getPath()); m.put("DSH_HOME", home + "/dsh"); if (k != null) m.put("DEEPSEEK_API_KEY", k); return m; }
  void startFake() throws Exception { if (fake != null) return; ProcessBuilder b = new ProcessBuilder(node, root + "/rt/app/engine/fake.mjs"); Engine.clean(b.environment()); b.environment().putAll(env(null)); fake = b.redirectErrorStream(true).start();
    BufferedReader r = new BufferedReader(new InputStreamReader(fake.getInputStream())); String x; while ((x = r.readLine()) != null && !x.startsWith("PORT ")) say(x); if (x == null) throw new IOException("Node 启动失败"); port = Integer.parseInt(x.substring(5));
    new Thread(() -> { try { String y; while ((y = r.readLine()) != null) { if (y.startsWith("TOOLS ")) tools = y.substring(6); if (y.startsWith("MESSAGES ")) fakeMessages = Integer.parseInt(y.substring(9)); } } catch (IOException z) { } }).start(); }
  long start(boolean useReal, String k, String... extra) throws Exception { if (e != null) e.kill(); ready = false; File ws = new File(home, "ws"); ws.mkdirs(); String patch = root + "/rt/app/engine/patch.yml";
    if (!useReal) { String y; try (FileInputStream i = new FileInputStream(patch)) { y = new String(read(i)); } y = y.replace("https://api.deepseek.com/anthropic", "http://127.0.0.1:" + port); patch = root + "/rt/app/engine/patch-fake.yml"; try (FileOutputStream w = new FileOutputStream(patch)) { w.write(y.getBytes()); } }
    List<String> c = new ArrayList<>(List.of(node, "--use-bundled-ca", "--expose-internals", "--import", "file://" + root + "/rt/app/engine/compat.mjs")); c.addAll(List.of(extra)); c.addAll(List.of(root + "/rt/app/node_modules/@deepseek-ai/dsh/lib/bin.js", "--profile", "sdk-minimal", "--patch", patch));
    long t = System.nanoTime(); e = new Engine(c, env(useReal ? k : "offline-self-check"), ws, this::event);
    try { e.call(30, "initialize", o("cwd", ws.getPath(), "provider", "deepseek-official", "model", "deepseek-flash", "approvalRequests", true)); } catch (Exception x) { String s = e.stderr; e.kill(); java.util.regex.Matcher q = java.util.regex.Pattern.compile("resource: '([^']*)'").matcher(s); throw new IOException(x.getMessage() + " " + (q.find() ? "被拒的路径 " + q.group(1) : s.substring(0, Math.min(400, s.length())))); }
    real = useReal; usedKey = k; ready = true; return ms(t); }
  void event(String m, JSONObject p) { long now = System.nanoTime();
    if (m.equals("aio/start")) { int s = p.optInt("turn") * 1000 + p.optInt("step"); if (s != step) { doneText += stepText; step = s; } stepText = ""; show(); }
    else if (m.equals("aio/text")) { texts++; if (firstText == 0) firstText = now; if (lastText != 0) maxGap = Math.max(maxGap, now - lastText); lastText = now; stepText += p.optString("text"); show(); }
    else if (m.equals("aio/draft")) { drafts++; StringBuilder s = new StringBuilder("\n\n等你确认（只展示，不写入）："); JSONArray a = p.optJSONArray("todos"); for (int i = 0; a != null && i < a.length(); i++) { JSONObject t = a.optJSONObject(i); s.append("\n· ").append(t.optString("title")).append("  ").append(t.optString("day")).append(' ').append(t.optString("time")).append(t.optString("relation").equals("before") ? " 前" : "").append(' ').append(t.optString("period")); } draftText = s.toString(); show(); } else trouble(p); }
  /** 引擎的错误事件只留错误说明，不留对话内容。 */
  void trouble(JSONObject p) { JSONObject v = p.optJSONObject("event"); if (v == null) return; String t = v.optString("type"), x = v.toString(); if (t.contains("error") || (t.startsWith("turn/end") && x.contains("rror"))) { java.util.regex.Matcher q = java.util.regex.Pattern.compile("\"message\":\"((?:[^\"\\\\]|\\\\.){1,240})").matcher(x); fault = t + " " + (q.find() ? q.group(1).replaceAll("(?i)(api key: ?)\\S+", "$1…").replaceAll("\\(request_id[^)]*\\)", "") : ""); } }
  void show() { if (real) { String s = doneText + stepText + draftText; ui.post(() -> chat.setText(s)); } }
  long turn(String session, String text, int sec) throws Exception { texts = drafts = 0; fault = ""; firstText = lastText = maxGap = 0; doneText = stepText = draftText = ""; step = -1; long t = System.nanoTime();
    e.call(20, "session/prompt", o("sessionId", session, "contentBlocks", new JSONArray().put(o("type", "text", "text", text)), "timeZone", TimeZone.getDefault().getID())); e.call(sec, "session/wait", o("sessionId", session)); return ms(t); }
  void check(boolean ok, String s) { note((ok ? "✓ " : "✗ ") + s); }

  /** Node 会沿上级目录找 node_modules 和 package.json，这些路径不存在，也要放行才不报错。 */
  String[] limits(String rt, String home) { List<String> a = new ArrayList<>(List.of("--permission", "--allow-addons", "--preserve-symlinks-main", "--allow-fs-read=" + rt, "--allow-fs-read=" + home, "--allow-fs-write=" + home, "--allow-fs-read=" + new File(node).getParentFile().getParent() + "/lib/node/*"));
    for (File d = new File(rt).getParentFile(); d != null; d = d.getParentFile()) { String q = d.getPath().equals("/") ? "" : d.getPath(); a.add("--allow-fs-read=" + q + "/node_modules/*"); a.add("--allow-fs-read=" + q + "/package.json"); } return a.toArray(new String[0]); }

  String fakeSession;
  void selfCheck() { try { say("开始自检…"); unpack(); startFake(); long[] t = new long[10]; for (int i = 0; i < 10; i++) t[i] = start(false, null); Arrays.sort(t); check(t[8] <= 3000, "启动引擎 10 次：中位 " + t[5] + " ms，第 9 位 " + t[8] + " ms，最慢 " + t[9] + " ms");
      int idle = e.pssMb(); fakeSession = "self-" + System.currentTimeMillis(); long a = turn(fakeSession, "明天下午三点前把开题报告改完", 30), b = turn(fakeSession, "改到周六", 30);
      check(texts > 0 && drafts == 1, "两轮对话 " + a + " / " + b + " ms，逐字 " + texts + " 段，草稿 " + drafts + " 份"); check(tools.equals("propose_draft"), "模型能用的工具：" + tools); int before = fakeMessages; note("引擎内存 启动后 " + idle + " MB，对话后 " + e.pssMb() + " MB");
      Future<?> cut = Executors.newSingleThreadExecutor().submit(() -> { try { Thread.sleep(2500); } catch (InterruptedException x) { } e.kill(); }); String err = "没有报错"; try { turn(fakeSession, "SLOW", 30); } catch (Exception x) { err = x.getMessage(); } cut.get(); boolean mid = texts > 0;
      long s = start(false, null); e.call(20, "session/resume", o("sessionId", fakeSession)); turn(fakeSession, "接着说", 30); check(mid && fakeMessages > before && drafts == 1, "回复中途杀掉引擎（" + err + "），" + s + " ms 重启并接回会话，历史 " + before + " → " + fakeMessages + " 条");
      String rt = root.getPath() + "/rt", hp = home.getPath(); try { long q = start(false, null, limits(rt, hp)); turn("perm-" + System.currentTimeMillis(), "测试", 30); check(drafts == 1, "Node 权限开关可用（只能读写引擎目录，不能开子进程），启动 " + q + " ms" + (drafts == 1 ? "" : "，但对话失败：" + fault)); } catch (Exception x) { check(false, "Node 权限开关不可用（不影响其他项）：" + x.getMessage().replaceAll("\\s+", " ")); }
      start(false, null); e.call(20, "session/resume", o("sessionId", fakeSession)); note("自检结束。现在锁屏或切到别的应用，等 1 分钟再回来。");
    } catch (Throwable x) { check(false, "自检中断：" + x.getMessage()); } }

  /** 离开时马上发一轮 30 秒的慢回复，回来看它有没有跑完。 */
  @Override protected void onStop() { super.onStop(); if (!ready || real || fakeSession == null || e.dead || bg != null) return; leftAt = System.nanoTime(); bgResult = null;
    bg = io.submit(() -> { try { long t = turn(fakeSession, "SLOW", 300); bgResult = "慢回复跑完，用时 " + t / 1000 + " 秒（正常约 30），最长停顿 " + maxGap / 1000000000 + " 秒，" + texts + "/30 字"; } catch (Exception x) { bgResult = "慢回复中断：" + x.getMessage() + "，收到 " + texts + "/30 字"; } }); }
  @Override protected void onStart() { super.onStart(); if (bg == null) return; long away = (System.nanoTime() - leftAt) / 1000000000; io.execute(() -> { bg = null; if (away < 35) { say("只离开了 " + away + " 秒，再试一次，至少 1 分钟"); return; }
      check(bgResult != null && bgResult.startsWith("慢回复跑完"), "离开 " + away + " 秒：" + bgResult); try { boolean alive = !e.dead; long s = 0; if (!alive) { s = start(false, null); e.call(20, "session/resume", o("sessionId", fakeSession)); } long t = turn(fakeSession, "回来了", 30); check(drafts == 1, "回来后" + (alive ? "引擎还在" : "引擎已被杀，" + s + " ms 重启") + "，再对话 " + t + " ms"); } catch (Exception x) { check(false, "回来后对话失败：" + x.getMessage()); } }); }

  void realTurn(String k, String m) { try { unpack(); SharedPreferences sp = getPreferences(0); String id = sp.getString("session", null); boolean fresh = id == null;
      if (e == null || e.dead || !real || !k.equals(usedKey)) { long s = start(true, k); note("真实模型：启动 " + s + " ms"); if (!fresh) try { e.call(20, "session/resume", o("sessionId", id)); note("✓ 接回上次的真实会话"); } catch (Exception x) { note("✗ 接回会话失败，已新开：" + x.getMessage()); fresh = true; } }
      if (fresh) { id = "real-" + System.currentTimeMillis(); }
      ui.post(() -> chat.setText("…")); String prompt = (fresh ? intro() : "") + m; long t0 = System.nanoTime(); long t = turn(id, prompt, 120); sp.edit().putString("session", id).apply();
      check(texts > 0 || drafts > 0, "真实模型一轮 " + t + " ms，首字 " + (firstText == 0 ? "无" : (firstText - t0) / 1000000 + " ms") + "，文字 " + texts + " 段，草稿 " + drafts + " 份，内存 " + e.pssMb() + " MB"); if (texts == 0 && drafts == 0) note("没有收到内容：" + fault);
    } catch (Throwable x) { check(false, "真实模型失败：" + x.getMessage()); } }
  String intro() { StringBuilder s = new StringBuilder("你是待办助手。把用户说的事整理成待办，用 propose_draft 提交，再用一句简短的中文说明。不要自己推算日期，从下表选：\n"); Calendar c = Calendar.getInstance(); SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd EEEE", Locale.CHINA); for (int i = 0; i < 15; i++) { s.append(f.format(c.getTime())).append(i == 0 ? "（今天）" : i == 1 ? "（明天）" : "").append('\n'); c.add(Calendar.DATE, 1); } return s.append("\n用户说：").toString(); }
  @Override protected void onDestroy() { if (e != null) e.kill(); if (fake != null) fake.destroyForcibly(); super.onDestroy(); }
}
