; ModuleID = 'programs.cpp'
source_filename = "programs.cpp"
target datalayout = "e-m:e-p:32:32-i64:64-n32-S128"
target triple = "riscv32-unknown-unknown-elf"

%struct.Ring = type { [5 x i32], i32, i32 }

; Function Attrs: mustprogress nofree norecurse nosync nounwind willreturn memory(none)
define dso_local i32 @ring_sum(i32 noundef %0) local_unnamed_addr #0 {
  %2 = alloca %struct.Ring, align 4
  call void @llvm.lifetime.start.p0(ptr nonnull %2) #3
  %3 = getelementptr inbounds nuw i8, ptr %2, i32 20
  store i32 0, ptr %3, align 4, !tbaa !10
  %4 = getelementptr inbounds nuw i8, ptr %2, i32 24
  store i32 0, ptr %4, align 4, !tbaa !12
  %5 = icmp eq i32 %0, 0
  br i1 %5, label %6, label %24

6:                                                ; preds = %43, %1
  %7 = phi i32 [ 0, %1 ], [ %44, %43 ]
  %8 = phi i32 [ 0, %1 ], [ %45, %43 ]
  store i32 %8, ptr %3, align 4
  store i32 %7, ptr %4, align 4
  %9 = icmp eq i32 %7, 0
  br i1 %9, label %22, label %10

10:                                               ; preds = %6
  %11 = load i32, ptr %3, align 4, !tbaa !10
  br label %12

12:                                               ; preds = %12, %10
  %13 = phi i32 [ 0, %10 ], [ %20, %12 ]
  %14 = phi i32 [ 0, %10 ], [ %19, %12 ]
  %15 = add i32 %13, %11
  %16 = urem i32 %15, 5
  %17 = getelementptr inbounds nuw i32, ptr %2, i32 %16
  %18 = load i32, ptr %17, align 4, !tbaa !6
  %19 = add i32 %18, %14
  %20 = add nuw i32 %13, 1
  %21 = icmp eq i32 %20, %7
  br i1 %21, label %22, label %12, !llvm.loop !13

22:                                               ; preds = %12, %6
  %23 = phi i32 [ 0, %6 ], [ %19, %12 ]
  call void @llvm.lifetime.end.p0(ptr nonnull %2) #3
  ret i32 %23

24:                                               ; preds = %1, %43
  %25 = phi i32 [ %46, %43 ], [ 0, %1 ]
  %26 = phi i32 [ %30, %43 ], [ 1, %1 ]
  %27 = phi i32 [ %45, %43 ], [ 0, %1 ]
  %28 = phi i32 [ %44, %43 ], [ 0, %1 ]
  %29 = mul i32 %26, 1664525
  %30 = add i32 %29, 1013904223
  %31 = lshr i32 %30, 20
  %32 = tail call i32 @llvm.umax.i32(i32 range(i32 0, 4096) %31, i32 100)
  %33 = tail call noundef range(i32 100, 3001) i32 @llvm.umin.i32(i32 %32, i32 3000)
  %34 = add i32 %28, %27
  %35 = urem i32 %34, 5
  %36 = getelementptr inbounds nuw i32, ptr %2, i32 %35
  store i32 %33, ptr %36, align 4, !tbaa !6
  %37 = icmp ult i32 %28, 5
  br i1 %37, label %38, label %40

38:                                               ; preds = %24
  %39 = add nuw nsw i32 %28, 1
  br label %43

40:                                               ; preds = %24
  %41 = add nuw nsw i32 %27, 1
  %42 = urem i32 %41, 5
  br label %43

43:                                               ; preds = %38, %40
  %44 = phi i32 [ %39, %38 ], [ %28, %40 ]
  %45 = phi i32 [ %27, %38 ], [ %42, %40 ]
  %46 = add nuw i32 %25, 1
  %47 = icmp eq i32 %46, %0
  br i1 %47, label %6, label %24, !llvm.loop !16
}

; Function Attrs: mustprogress nocallback nofree nosync nounwind willreturn memory(argmem: readwrite)
declare void @llvm.lifetime.start.p0(ptr captures(none)) #1

; Function Attrs: mustprogress nocallback nofree nosync nounwind willreturn memory(argmem: readwrite)
declare void @llvm.lifetime.end.p0(ptr captures(none)) #1

; Function Attrs: nocallback nocreateundeforpoison nofree nosync nounwind speculatable willreturn memory(none)
declare i32 @llvm.umin.i32(i32, i32) #2

; Function Attrs: nocallback nocreateundeforpoison nofree nosync nounwind speculatable willreturn memory(none)
declare i32 @llvm.umax.i32(i32, i32) #2

attributes #0 = { mustprogress nofree norecurse nosync nounwind willreturn memory(none) "no-builtins" "no-jump-tables"="true" "no-trapping-math"="true" "stack-protector-buffer-size"="8" "target-cpu"="generic-rv32" "target-features"="+32bit,+i,+m,+zmmul,-a,-b,-c,-d,-e,-experimental-p,-experimental-smpmpmt,-experimental-svukte,-experimental-xrivosvisni,-experimental-xrivosvizip,-experimental-xsfmclic,-experimental-xsfsclic,-experimental-zibi,-experimental-zicfilp,-experimental-zicfiss,-experimental-zvbc32e,-experimental-zvfbfa,-experimental-zvfofp8min,-experimental-zvkgs,-experimental-zvqdotq,-f,-h,-q,-relax,-sdext,-sdtrig,-sha,-shcounterenw,-shgatpa,-shlcofideleg,-shtvala,-shvsatpa,-shvstvala,-shvstvecd,-smaia,-smcdeleg,-smcntrpmf,-smcsrind,-smctr,-smdbltrp,-smepmp,-smmpm,-smnpm,-smrnmi,-smstateen,-ssaia,-ssccfg,-ssccptr,-sscofpmf,-sscounterenw,-sscsrind,-ssctr,-ssdbltrp,-ssnpm,-sspm,-ssqosid,-ssstateen,-ssstrict,-sstc,-sstvala,-sstvecd,-ssu64xl,-supm,-svade,-svadu,-svbare,-svinval,-svnapot,-svpbmt,-svvptc,-v,-xandesbfhcvt,-xandesperf,-xandesvbfhcvt,-xandesvdot,-xandesvpackfph,-xandesvsinth,-xandesvsintload,-xcvalu,-xcvbi,-xcvbitmanip,-xcvelw,-xcvmac,-xcvmem,-xcvsimd,-xmipscbop,-xmipscmov,-xmipsexectl,-xmipslsp,-xqccmp,-xqci,-xqcia,-xqciac,-xqcibi,-xqcibm,-xqcicli,-xqcicm,-xqcics,-xqcicsr,-xqciint,-xqciio,-xqcilb,-xqcili,-xqcilia,-xqcilo,-xqcilsm,-xqcisim,-xqcisls,-xqcisync,-xsfcease,-xsfmm128t,-xsfmm16t,-xsfmm32a16f,-xsfmm32a32f,-xsfmm32a8f,-xsfmm32a8i,-xsfmm32t,-xsfmm64a64f,-xsfmm64t,-xsfmmbase,-xsfvcp,-xsfvfbfexp16e,-xsfvfexp16e,-xsfvfexp32e,-xsfvfexpa,-xsfvfexpa64e,-xsfvfnrclipxfqf,-xsfvfwmaccqqq,-xsfvqmaccdod,-xsfvqmaccqoq,-xsifivecdiscarddlone,-xsifivecflushdlone,-xsmtvdot,-xtheadba,-xtheadbb,-xtheadbs,-xtheadcmo,-xtheadcondmov,-xtheadfmemidx,-xtheadmac,-xtheadmemidx,-xtheadmempair,-xtheadsync,-xtheadvdot,-xventanacondops,-xwchc,-za128rs,-za64rs,-zaamo,-zabha,-zacas,-zalasr,-zalrsc,-zama16b,-zawrs,-zba,-zbb,-zbc,-zbkb,-zbkc,-zbkx,-zbs,-zca,-zcb,-zcd,-zce,-zcf,-zclsd,-zcmop,-zcmp,-zcmt,-zdinx,-zfa,-zfbfmin,-zfh,-zfhmin,-zfinx,-zhinx,-zhinxmin,-zic64b,-zicbom,-zicbop,-zicboz,-ziccamoa,-ziccamoc,-ziccif,-zicclsm,-ziccrse,-zicntr,-zicond,-zicsr,-zifencei,-zihintntl,-zihintpause,-zihpm,-zilsd,-zimop,-zk,-zkn,-zknd,-zkne,-zknh,-zkr,-zks,-zksed,-zksh,-zkt,-ztso,-zvbb,-zvbc,-zve32f,-zve32x,-zve64d,-zve64f,-zve64x,-zvfbfmin,-zvfbfwma,-zvfh,-zvfhmin,-zvkb,-zvkg,-zvkn,-zvknc,-zvkned,-zvkng,-zvknha,-zvknhb,-zvks,-zvksc,-zvksed,-zvksg,-zvksh,-zvkt,-zvl1024b,-zvl128b,-zvl16384b,-zvl2048b,-zvl256b,-zvl32768b,-zvl32b,-zvl4096b,-zvl512b,-zvl64b,-zvl65536b,-zvl8192b" }
attributes #1 = { mustprogress nocallback nofree nosync nounwind willreturn memory(argmem: readwrite) }
attributes #2 = { nocallback nocreateundeforpoison nofree nosync nounwind speculatable willreturn memory(none) }
attributes #3 = { nounwind }

!llvm.module.flags = !{!0, !1, !2, !4}
!llvm.ident = !{!5}
!llvm.errno.tbaa = !{!6}

!0 = !{i32 1, !"wchar_size", i32 4}
!1 = !{i32 1, !"target-abi", !"ilp32"}
!2 = !{i32 6, !"riscv-isa", !3}
!3 = !{!"rv32i2p1_m2p0_zmmul1p0"}
!4 = !{i32 8, !"SmallDataLimit", i32 0}
!5 = !{!"Homebrew clang version 22.1.8"}
!6 = !{!7, !7, i64 0}
!7 = !{!"int", !8, i64 0}
!8 = !{!"omnipotent char", !9, i64 0}
!9 = !{!"Simple C++ TBAA"}
!10 = !{!11, !7, i64 20}
!11 = !{!"_ZTS4RingIjLi5EE", !8, i64 0, !7, i64 20, !7, i64 24}
!12 = !{!11, !7, i64 24}
!13 = distinct !{!13, !14, !15}
!14 = !{!"llvm.loop.mustprogress"}
!15 = !{!"llvm.loop.unroll.disable"}
!16 = distinct !{!16, !14, !15}
