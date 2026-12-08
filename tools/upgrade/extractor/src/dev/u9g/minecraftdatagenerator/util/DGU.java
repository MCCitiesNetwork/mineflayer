package dev.u9g.minecraftdatagenerator.util;

import net.minecraft.locale.Language;
import net.minecraft.server.MinecraftServer;
import net.minecraft.world.level.Level;

public class DGU {
    // MCN: set by mcn.extractor.Launcher; upstream reads it from FabricLoader.getGameInstance().
    private static MinecraftServer server;

    public static void setServer(MinecraftServer server) {
        DGU.server = server;
    }

    public static MinecraftServer getCurrentlyRunningServer() {
        return server;
    }

    public static String translateText(String translationKey) {
        return Language.getInstance().getOrDefault(translationKey);
    }

    public static Level getWorld() {
        return getCurrentlyRunningServer().overworld();
    }
}
