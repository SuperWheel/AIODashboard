package sp;
import android.app.Activity; import android.os.Bundle; import android.util.Log; import java.io.*; import java.util.*;
public class Main extends Activity {
  void run(File cwd, Map<String,String> env, String... cmd) { long t=System.nanoTime();
    try { ProcessBuilder b=new ProcessBuilder(cmd).directory(cwd).redirectErrorStream(true); b.environment().putAll(env); Process p=b.start();
      BufferedReader r=new BufferedReader(new InputStreamReader(p.getInputStream())); String l; while((l=r.readLine())!=null) Log.i("SPIKE", l.length()>700?l.substring(0,700):l);
      Log.i("SPIKE","== rc="+p.waitFor()+" ms="+(System.nanoTime()-t)/1000000+" "+cmd[0]);
    } catch(Throwable e){ Log.i("SPIKE","== EXC "+cmd[0]+" "+e.getMessage()); } }
  @Override public void onCreate(Bundle s){ super.onCreate(s); final String hold=String.valueOf(getIntent().getIntExtra("hold",0)); new Thread(){ public void run(){ try{
    File f=getFilesDir(); String n=getApplicationInfo().nativeLibraryDir+"/libnode_exec.so"; Map<String,String> env=new HashMap<>(); File lib=new File(f,"rtlib");
    env.put("LD_LIBRARY_PATH",lib.getPath()); env.put("HOLD",hold);
    if(!new File(f,"app/drv").exists()){ long t=System.nanoTime(); for(String a:new String[]{"min.tar","rtlib.tar"}){ InputStream i=getAssets().open(a); File o=new File(f,a); OutputStream w=new FileOutputStream(o); byte[] b=new byte[1<<20]; int k; while((k=i.read(b))>0) w.write(b,0,k); w.close(); File d=new File(f,a.equals("min.tar")?"app":"rtlib"); d.mkdirs(); Main.this.run(f,env,"/system/bin/tar","xf",o.getPath(),"-C",d.getPath()); o.delete(); } Log.i("SPIKE","== unpack ms="+(System.nanoTime()-t)/1000000);
      Main.this.run(f,env,"/system/bin/cp",n,f.getPath()+"/node_copy"); Main.this.run(f,env,"/system/bin/chmod","755",f.getPath()+"/node_copy"); Main.this.run(f,env,f.getPath()+"/node_copy","-v"); }
    Main.this.run(f,env,"/system/bin/id"); File h=new File(f,"home"); h.mkdirs(); String app=f.getPath()+"/app";
    Main.this.run(f,env,n,app+"/drv/drive.mjs",app,h.getPath(),"--expose-internals","--import","file://"+app+"/drv/compat.mjs");
  }catch(Throwable e){Log.i("SPIKE","== FAIL "+e);} } }.start(); } }
