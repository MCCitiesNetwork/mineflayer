package mcn.extractor;

import com.google.gson.JsonElement;
import com.google.gson.internal.Streams;
import com.google.gson.stream.JsonWriter;
import dev.u9g.minecraftdatagenerator.generators.IDataGenerator;
import dev.u9g.minecraftdatagenerator.util.DGU;
import net.minecraft.resources.Identifier;
import net.minecraft.server.MinecraftServer;
import net.minecraft.world.flag.FeatureFlags;

import java.io.Writer;
import java.lang.reflect.Field;
import java.lang.reflect.Modifier;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import java.util.stream.Stream;

/**
 * Runs the vendored minecraft-data-generator generators inside a vanilla
 * dedicated server, without Fabric. It stands in for the generator's three
 * mixins:
 *  - EULA: writes eula.txt.
 *  - Data packs: enables every feature-flag pack through server.properties
 *    initial-enabled-packs (the world is always new, so this applies).
 *  - Ready: starts net.minecraft.server.Main, finds the server through the
 *    shutdown hook Main registers, waits for isReady(), then runs the
 *    generators on the server thread.
 *
 * Usage (working directory = a fresh run directory):
 *   java --add-opens java.base/java.lang=ALL-UNNAMED -cp ... mcn.extractor.Launcher <outDir> <port>
 */
public final class Launcher {
    private static final String GENERATORS_PACKAGE = "dev.u9g.minecraftdatagenerator.generators";
    private static final long FIND_SERVER_MS = 120_000;
    private static final long READY_MS = 15 * 60_000;

    public static void main(String[] args) throws Exception {
        if (args.length != 2) {
            System.err.println("usage: Launcher <outDir> <port>");
            System.exit(2);
        }
        Path out = Path.of(args[0]).toAbsolutePath();
        int port = Integer.parseInt(args[1]);

        String packs = FeatureFlags.REGISTRY.toNames(FeatureFlags.REGISTRY.allFlags()).stream()
                .map(Identifier::getPath).sorted().collect(Collectors.joining(","));
        Files.writeString(Path.of("eula.txt"), "eula=true\n");
        Files.writeString(Path.of("server.properties"), String.join("\n",
                "online-mode=false",
                "server-port=" + port,
                "initial-enabled-packs=" + packs,
                "level-name=world",
                "spawn-protection=0",
                "max-tick-time=-1",
                "sync-chunk-writes=false",
                "enable-rcon=false",
                "enable-query=false",
                "") );
        log("enabled packs: " + packs);

        net.minecraft.server.Main.main(new String[]{"--nogui"});

        MinecraftServer server = findServer();
        long deadline = System.currentTimeMillis() + READY_MS;
        while (!server.isReady()) {
            if (server.isStopped() || !server.isRunning()) fail("the server stopped before it was ready; see logs/latest.log");
            if (System.currentTimeMillis() > deadline) fail("the server was not ready after " + READY_MS / 1000 + "s");
            Thread.sleep(250);
        }

        DGU.setServer(server);
        int failed = server.submit(() -> runGenerators(out)).get();
        log(failed == 0 ? "data generation successful" : failed + " generator(s) failed");
        Runtime.getRuntime().halt(failed == 0 ? 0 : 1);
    }

    // Main keeps the server only in its shutdown hook thread; read it from there.
    private static MinecraftServer findServer() throws Exception {
        Class<?> hooksClass = Class.forName("java.lang.ApplicationShutdownHooks");
        Field hooksField = hooksClass.getDeclaredField("hooks");
        hooksField.setAccessible(true);
        long deadline = System.currentTimeMillis() + FIND_SERVER_MS;
        while (System.currentTimeMillis() < deadline) {
            List<Thread> hooks;
            synchronized (hooksClass) {
                hooks = new ArrayList<>(((Map<?, ?>) hooksField.get(null)).keySet().stream().map(Thread.class::cast).toList());
            }
            for (Thread hook : hooks) {
                for (Class<?> c = hook.getClass(); c != Thread.class && c != null; c = c.getSuperclass()) {
                    for (Field f : c.getDeclaredFields()) {
                        if (!Modifier.isStatic(f.getModifiers()) && MinecraftServer.class.isAssignableFrom(f.getType())) {
                            f.setAccessible(true);
                            Object value = f.get(hook);
                            if (value != null) return (MinecraftServer) value;
                        }
                    }
                }
            }
            Thread.sleep(100);
        }
        fail("no server found in the shutdown hooks; net.minecraft.server.Main may have failed to start it (see logs/latest.log) or no longer registers a hook holding it");
        return null;
    }

    private static int runGenerators(Path out) {
        int failed = 0;
        try {
            Files.createDirectories(out);
            for (IDataGenerator generator : loadGenerators()) {
                if (!generator.isEnabled()) {
                    log("skipping disabled generator " + generator.getDataName());
                    continue;
                }
                try {
                    JsonElement json = generator.generateDataJson();
                    try (Writer writer = Files.newBufferedWriter(out.resolve(generator.getDataName() + ".json"), StandardCharsets.UTF_8)) {
                        JsonWriter jsonWriter = new JsonWriter(writer);
                        jsonWriter.setIndent("  ");
                        Streams.write(json, jsonWriter);
                    }
                    log("generated " + generator.getDataName() + ".json");
                } catch (Throwable t) {
                    failed++;
                    System.err.println("[extractor] generator " + generator.getDataName() + " failed:");
                    t.printStackTrace();
                }
            }
        } catch (Throwable t) {
            failed++;
            t.printStackTrace();
        }
        return failed;
    }

    // Every concrete IDataGenerator in the generators package of our own classes directory.
    private static List<IDataGenerator> loadGenerators() throws Exception {
        URI location = Launcher.class.getProtectionDomain().getCodeSource().getLocation().toURI();
        Path dir = Path.of(location).resolve(GENERATORS_PACKAGE.replace('.', '/'));
        List<IDataGenerator> generators = new ArrayList<>();
        try (Stream<Path> files = Files.list(dir)) {
            for (Path file : files.sorted(Comparator.comparing(Path::toString)).toList()) {
                String name = file.getFileName().toString();
                if (!name.endsWith(".class") || name.contains("$")) continue;
                Class<?> c = Class.forName(GENERATORS_PACKAGE + "." + name.substring(0, name.length() - 6));
                if (IDataGenerator.class.isAssignableFrom(c) && !c.isInterface() && !Modifier.isAbstract(c.getModifiers())) {
                    generators.add((IDataGenerator) c.getDeclaredConstructor().newInstance());
                }
            }
        }
        return generators;
    }

    private static void log(String message) {
        System.out.println("[extractor] " + message);
    }

    private static void fail(String message) {
        System.err.println("[extractor] " + message);
        Runtime.getRuntime().halt(1);
    }
}
