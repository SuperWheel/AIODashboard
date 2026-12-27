package aio.spike;
import java.io.*; import java.nio.charset.StandardCharsets; import java.util.*; import java.util.concurrent.*; import org.json.*;
/** 一个 DSH 子进程：标准输入输出上的逐行 JSON-RPC。 */
class Engine {
  interface Listener { void on(String method, JSONObject params); }
  final Process p; final long pid; private final Writer in; private int next = 0; volatile boolean dead; volatile String stderr = "";
  private final Map<Integer, CompletableFuture<JSONObject>> pending = new ConcurrentHashMap<>();
  Engine(List<String> cmd, Map<String, String> env, File cwd, Listener l) throws Exception {
    ProcessBuilder b = new ProcessBuilder(cmd).directory(cwd); clean(b.environment()); b.environment().putAll(env);
    p = b.start(); String s = p.toString(); pid = Long.parseLong(s.replaceAll(".*pid=(\\d+).*", "$1")); // 安卓的 Process 没有 pid()
    in = new OutputStreamWriter(p.getOutputStream(), StandardCharsets.UTF_8);
    new Thread(() -> { try { BufferedReader r = new BufferedReader(new InputStreamReader(p.getErrorStream())); String x; while ((x = r.readLine()) != null) if (stderr.length() < 6000) stderr += x + "\n"; } catch (IOException e) { } }).start();
    new Thread(() -> { try { BufferedReader r = new BufferedReader(new InputStreamReader(p.getInputStream(), StandardCharsets.UTF_8)); String x;
        while ((x = r.readLine()) != null) { JSONObject m; try { m = new JSONObject(x); } catch (JSONException e) { continue; }
          if (m.has("method")) { JSONObject q = m.optJSONObject("params"); l.on(m.getString("method"), q == null ? new JSONObject() : q); }
          else { CompletableFuture<JSONObject> f = pending.remove(m.optInt("id")); if (f == null) continue;
            if (m.has("error")) f.completeExceptionally(new IOException(m.getJSONObject("error").optString("message"))); else { JSONObject q = m.optJSONObject("result"); f.complete(q == null ? new JSONObject() : q); } } }
      } catch (Exception e) { } dead = true; for (CompletableFuture<JSONObject> f : pending.values()) f.completeExceptionally(new IOException("引擎已退出")); }).start();
  }
  /** 不继承应用的环境，避免外部变量改掉模型地址。 */
  static void clean(Map<String, String> e) { e.keySet().removeIf(k -> !k.startsWith("ANDROID_") && !k.equals("PATH")); }
  JSONObject call(int sec, String method, JSONObject params) throws Exception {
    CompletableFuture<JSONObject> f = new CompletableFuture<>(); int id;
    synchronized (this) { if (dead) throw new IOException("引擎已退出"); id = ++next; pending.put(id, f); in.write(new JSONObject().put("jsonrpc", "2.0").put("id", id).put("method", method).put("params", params) + "\n"); in.flush(); }
    try { return f.get(sec, TimeUnit.SECONDS); } catch (ExecutionException e) { throw new IOException(e.getCause().getMessage()); } catch (TimeoutException e) { throw new IOException(method + " 超过 " + sec + " 秒"); }
  }
  void kill() { dead = true; p.destroyForcibly(); try { p.waitFor(); } catch (InterruptedException e) { } }
  int pssMb() { try (BufferedReader r = new BufferedReader(new FileReader("/proc/" + pid + "/smaps_rollup"))) { String x; while ((x = r.readLine()) != null) if (x.startsWith("Pss:")) return Integer.parseInt(x.replaceAll("\\D", "")) / 1024; } catch (Exception e) { } return -1; }
}
