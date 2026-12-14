package net.microi.print;

import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothSocket;
import android.util.Base64;
import java.io.IOException;
import java.io.OutputStream;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.ScheduledThreadPoolExecutor;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/** 一个对象只负责一次连接。Native.js 只能投递工作和读取内存状态。 */
public final class PrinterChannel {
    private static final UUID SPP = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB");
    private static final ScheduledThreadPoolExecutor timers = new ScheduledThreadPoolExecutor(1);
    static { timers.setRemoveOnCancelPolicy(true); }

    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final AtomicReference<BluetoothSocket> current = new AtomicReference<>();
    private volatile String state = "idle";
    private OutputStream output;
    private ScheduledFuture<?> deadline;
    private int operation;

    public String status() { return state; }

    public synchronized void start(String address) {
        if (!state.equals("idle")) return;
        begin("connecting", 12);
        worker.execute(() -> {
            try {
                BluetoothAdapter adapter = BluetoothAdapter.getDefaultAdapter();
                if (adapter == null || !adapter.isEnabled()) throw new IOException("蓝牙未开启");
                BluetoothDevice device = adapter.getRemoteDevice(address);
                if (device.getBondState() != BluetoothDevice.BOND_BONDED) throw new IOException("请先在系统蓝牙中配对");
                adapter.cancelDiscovery();
                // 保留厂商通道 1 的兼容路径。仅握手阶段允许切换，一旦写入就不能重发。
                try {
                    connect((BluetoothSocket) device.getClass().getMethod("createRfcommSocket", int.class).invoke(device, 1));
                } catch (Exception first) {
                    if (!state.equals("connecting")) return;
                    connect(device.createInsecureRfcommSocketToServiceRecord(SPP));
                }
                complete();
            } catch (Exception error) {
                fail("经典蓝牙连接失败：" + error.getMessage());
            }
        });
    }

    private void connect(BluetoothSocket socket) throws IOException {
        if (socket == null) throw new IOException("无法创建蓝牙连接");
        current.set(socket);
        try {
            if (!state.equals("connecting")) throw new IOException("已取消");
            socket.connect();
            if (!socket.isConnected()) throw new IOException("连接未建立");
            output = socket.getOutputStream();
        } catch (IOException | RuntimeException error) {
            if (current.compareAndSet(socket, null)) release(socket);
            throw error;
        }
    }

    public synchronized boolean send(String encoded) {
        if (!state.equals("ready") || encoded == null || encoded.length() > 1024) return false;
        begin("writing", 8);
        worker.execute(() -> {
            try {
                output.write(Base64.decode(encoded, Base64.NO_WRAP));
                output.flush();
                complete();
            } catch (Exception error) {
                fail("写入失败，请核对出纸情况：" + error.getMessage());
            }
        });
        return true;
    }

    // 计时器独立于被阻塞的连接线程。过期的超时回调不能关闭下一次写入。
    private synchronized void begin(String next, int seconds) {
        state = next;
        int ticket = ++operation;
        deadline = timers.schedule(() -> {
            synchronized (this) {
                if (operation == ticket) fail(next.equals("writing") ? "打印超时，请核对出纸情况" : "经典蓝牙连接超时");
            }
        }, seconds, TimeUnit.SECONDS);
    }

    private synchronized void complete() {
        if (worker.isShutdown()) return;
        ++operation;
        deadline.cancel(false);
        state = "ready";
    }

    public void cancel() { fail("已断开"); }

    private synchronized void fail(String message) {
        if (worker.isShutdown()) return;
        ++operation;
        state = "error:" + message;
        if (deadline != null) deadline.cancel(false);
        worker.shutdownNow();
        BluetoothSocket socket = current.getAndSet(null);
        // close 会唤醒连接线程，也可能等待蓝牙服务，不能占用 UI 或看门狗线程。
        if (socket != null) new Thread(() -> release(socket), "Microi-PrinterClose").start();
    }

    private static void release(BluetoothSocket socket) {
        try { socket.close(); } catch (IOException ignored) { /* 已关闭的链路无需重试 */ }
    }
}
