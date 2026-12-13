; ModuleID = '../native-law/memory_probe.c'
source_filename = "../native-law/memory_probe.c"
target datalayout = "e-m:e-p:32:32-i64:64-n32-S128"
target triple = "riscv32-unknown-unknown-elf"

; Function Attrs: nofree noreturn nounwind memory(readwrite, target_mem0: none, target_mem1: none)
define dso_local void @_start() local_unnamed_addr #0 {
entry:
  %a = alloca [8 x i32], align 4
  %bytes = alloca [8 x i8], align 1
  call void @llvm.lifetime.start.p0(ptr nonnull %a) #3
  br label %for.body

for.body:                                         ; preds = %entry, %for.body
  %seed.0160 = phi i32 [ 19088743, %entry ], [ %add, %for.body ]
  %i.0159 = phi i32 [ 0, %entry ], [ %inc, %for.body ]
  %mul = mul i32 %seed.0160, 1103515245
  %add = add i32 %mul, 12345
  %shr = lshr i32 %add, 9
  %arrayidx = getelementptr inbounds nuw i32, ptr %a, i32 %i.0159
  store i32 %shr, ptr %arrayidx, align 4, !tbaa !6
  %inc = add nuw nsw i32 %i.0159, 1
  %exitcond.not = icmp eq i32 %inc, 8
  br i1 %exitcond.not, label %for.body5, label %for.body, !llvm.loop !10

for.body5:                                        ; preds = %for.body, %while.end
  %i1.0164 = phi i32 [ %inc16, %while.end ], [ 1, %for.body ]
  %arrayidx6 = getelementptr inbounds nuw i32, ptr %a, i32 %i1.0164
  %0 = load i32, ptr %arrayidx6, align 4, !tbaa !6
  br label %land.rhs

land.rhs:                                         ; preds = %for.body5, %while.body
  %j.0.in162 = phi i32 [ %i1.0164, %for.body5 ], [ %j.0163, %while.body ]
  %j.0163 = add nsw i32 %j.0.in162, -1
  %arrayidx8 = getelementptr inbounds nuw i32, ptr %a, i32 %j.0163
  %1 = load i32, ptr %arrayidx8, align 4, !tbaa !6
  %cmp9 = icmp ugt i32 %1, %0
  br i1 %cmp9, label %while.body, label %while.end

while.body:                                       ; preds = %land.rhs
  %arrayidx12 = getelementptr inbounds nuw i32, ptr %a, i32 %j.0.in162
  store i32 %1, ptr %arrayidx12, align 4, !tbaa !6
  %cmp7 = icmp sgt i32 %j.0.in162, 1
  br i1 %cmp7, label %land.rhs, label %while.end, !llvm.loop !13

while.end:                                        ; preds = %while.body, %land.rhs
  %j.0.in.lcssa = phi i32 [ 0, %while.body ], [ %j.0.in162, %land.rhs ]
  %arrayidx14 = getelementptr inbounds i32, ptr %a, i32 %j.0.in.lcssa
  store i32 %0, ptr %arrayidx14, align 4, !tbaa !6
  %inc16 = add nuw nsw i32 %i1.0164, 1
  %exitcond169.not = icmp eq i32 %inc16, 8
  br i1 %exitcond169.not, label %for.body22, label %for.body5, !llvm.loop !14

for.cond.cleanup21:                               ; preds = %if.end
  call void @llvm.lifetime.start.p0(ptr nonnull %bytes) #3
  br label %for.body37

for.body22:                                       ; preds = %while.end, %if.end
  %sorted.0167 = phi i32 [ %sorted.1, %if.end ], [ 1, %while.end ]
  %i18.0166 = phi i32 [ %inc30, %if.end ], [ 0, %while.end ]
  %chk.0165 = phi i32 [ %mul28, %if.end ], [ -2128831035, %while.end ]
  %tobool.not = icmp eq i32 %i18.0166, 0
  br i1 %tobool.not, label %if.end, label %if.then

if.then:                                          ; preds = %for.body22
  %2 = getelementptr i32, ptr %a, i32 %i18.0166
  %arrayidx24 = getelementptr i8, ptr %2, i32 -4
  %3 = load i32, ptr %arrayidx24, align 4, !tbaa !6
  %4 = load i32, ptr %2, align 4, !tbaa !6
  %cmp26.not = icmp ugt i32 %3, %4
  %and = select i1 %cmp26.not, i32 0, i32 %sorted.0167
  br label %if.end

if.end:                                           ; preds = %if.then, %for.body22
  %sorted.1 = phi i32 [ %and, %if.then ], [ %sorted.0167, %for.body22 ]
  %arrayidx27 = getelementptr inbounds nuw i32, ptr %a, i32 %i18.0166
  %5 = load i32, ptr %arrayidx27, align 4, !tbaa !6
  %xor = xor i32 %5, %chk.0165
  %mul28 = mul i32 %xor, 16777619
  %inc30 = add nuw nsw i32 %i18.0166, 1
  %exitcond170.not = icmp eq i32 %inc30, 8
  br i1 %exitcond170.not, label %for.cond.cleanup21, label %for.body22, !llvm.loop !15

for.cond.cleanup36:                               ; preds = %for.body37
  %arrayidx45 = getelementptr inbounds nuw i8, ptr %bytes, i32 2
  %6 = load volatile i16, ptr %arrayidx45, align 2, !tbaa !16
  %arrayidx47 = getelementptr inbounds nuw i8, ptr %bytes, i32 6
  %7 = load volatile i16, ptr %arrayidx47, align 2, !tbaa !16
  %arrayidx50 = getelementptr inbounds nuw i8, ptr %bytes, i32 3
  %8 = load volatile i8, ptr %arrayidx50, align 1, !tbaa !18
  %arrayidx52 = getelementptr inbounds nuw i8, ptr %bytes, i32 4
  store volatile i16 4660, ptr %arrayidx52, align 2, !tbaa !16
  %9 = load volatile i32, ptr %arrayidx52, align 4, !tbaa !6
  %tobool54.not = icmp eq i32 %sorted.1, 0
  %conv55 = select i1 %tobool54.not, i8 120, i8 111
  store volatile i8 %conv55, ptr inttoptr (i32 268435456 to ptr), align 268435456, !tbaa !18
  %conv58 = select i1 %tobool54.not, i8 120, i8 107
  store volatile i8 %conv58, ptr inttoptr (i32 268435456 to ptr), align 268435456, !tbaa !18
  store volatile i8 32, ptr inttoptr (i32 268435456 to ptr), align 268435456, !tbaa !18
  br label %for.body.i

for.body.i:                                       ; preds = %for.body.i, %for.cond.cleanup36
  %i.08.i = phi i32 [ 28, %for.cond.cleanup36 ], [ %sub3.i, %for.body.i ]
  %shr.i = lshr i32 %mul28, %i.08.i
  %and.i = and i32 %shr.i, 15
  %cmp1.i = icmp samesign ult i32 %and.i, 10
  %add.i = or disjoint i32 %and.i, 48
  %sub.i = add nuw nsw i32 %and.i, 87
  %cond.i = select i1 %cmp1.i, i32 %add.i, i32 %sub.i
  %conv.i = trunc nuw nsw i32 %cond.i to i8
  store volatile i8 %conv.i, ptr inttoptr (i32 268435456 to ptr), align 268435456, !tbaa !18
  %sub3.i = add nsw i32 %i.08.i, -4
  %cmp.not.i = icmp eq i32 %i.08.i, 0
  br i1 %cmp.not.i, label %hex32.exit, label %for.body.i, !llvm.loop !19

hex32.exit:                                       ; preds = %for.body.i
  store volatile i8 32, ptr inttoptr (i32 268435456 to ptr), align 268435456, !tbaa !18
  %mul28.frozen = freeze i32 %mul28
  %div = udiv i32 %mul28.frozen, 1000
  br label %for.body.i87

for.body.i87:                                     ; preds = %for.body.i87, %hex32.exit
  %i.08.i88 = phi i32 [ 28, %hex32.exit ], [ %sub3.i96, %for.body.i87 ]
  %shr.i89 = lshr i32 %div, %i.08.i88
  %and.i90 = and i32 %shr.i89, 15
  %cmp1.i91 = icmp samesign ult i32 %and.i90, 10
  %add.i92 = or disjoint i32 %and.i90, 48
  %sub.i93 = add nuw nsw i32 %and.i90, 87
  %cond.i94 = select i1 %cmp1.i91, i32 %add.i92, i32 %sub.i93
  %conv.i95 = trunc nuw nsw i32 %cond.i94 to i8
  store volatile i8 %conv.i95, ptr inttoptr (i32 268435456 to ptr), align 268435456, !tbaa !18
  %sub3.i96 = add nsw i32 %i.08.i88, -4
  %cmp.not.i97 = icmp eq i32 %i.08.i88, 0
  br i1 %cmp.not.i97, label %hex32.exit98, label %for.body.i87, !llvm.loop !19

hex32.exit98:                                     ; preds = %for.body.i87
  store volatile i8 32, ptr inttoptr (i32 268435456 to ptr), align 268435456, !tbaa !18
  %10 = mul i32 %div, 1000
  %rem.decomposed = sub i32 %mul28.frozen, %10
  br label %for.body.i99

for.body.i99:                                     ; preds = %for.body.i99, %hex32.exit98
  %i.08.i100 = phi i32 [ 28, %hex32.exit98 ], [ %sub3.i108, %for.body.i99 ]
  %shr.i101 = lshr i32 %rem.decomposed, %i.08.i100
  %and.i102 = and i32 %shr.i101, 15
  %cmp1.i103 = icmp samesign ult i32 %and.i102, 10
  %add.i104 = or disjoint i32 %and.i102, 48
  %sub.i105 = add nuw nsw i32 %and.i102, 87
  %cond.i106 = select i1 %cmp1.i103, i32 %add.i104, i32 %sub.i105
  %conv.i107 = trunc nuw nsw i32 %cond.i106 to i8
  store volatile i8 %conv.i107, ptr inttoptr (i32 268435456 to ptr), align 268435456, !tbaa !18
  %sub3.i108 = add nsw i32 %i.08.i100, -4
  %cmp.not.i109 = icmp eq i32 %i.08.i100, 0
  br i1 %cmp.not.i109, label %hex32.exit110, label %for.body.i99, !llvm.loop !19

hex32.exit110:                                    ; preds = %for.body.i99
  %conv46 = sext i16 %6 to i32
  %conv48 = sext i16 %7 to i32
  %add49 = add nsw i32 %conv48, %conv46
  store volatile i8 32, ptr inttoptr (i32 268435456 to ptr), align 268435456, !tbaa !18
  br label %for.body.i111

for.body.i111:                                    ; preds = %for.body.i111, %hex32.exit110
  %i.08.i112 = phi i32 [ 28, %hex32.exit110 ], [ %sub3.i120, %for.body.i111 ]
  %shr.i113 = lshr i32 %add49, %i.08.i112
  %and.i114 = and i32 %shr.i113, 15
  %cmp1.i115 = icmp samesign ult i32 %and.i114, 10
  %add.i116 = or disjoint i32 %and.i114, 48
  %sub.i117 = add nuw nsw i32 %and.i114, 87
  %cond.i118 = select i1 %cmp1.i115, i32 %add.i116, i32 %sub.i117
  %conv.i119 = trunc nuw nsw i32 %cond.i118 to i8
  store volatile i8 %conv.i119, ptr inttoptr (i32 268435456 to ptr), align 268435456, !tbaa !18
  %sub3.i120 = add nsw i32 %i.08.i112, -4
  %cmp.not.i121 = icmp eq i32 %i.08.i112, 0
  br i1 %cmp.not.i121, label %hex32.exit122, label %for.body.i111, !llvm.loop !19

hex32.exit122:                                    ; preds = %for.body.i111
  %conv51 = zext i8 %8 to i32
  store volatile i8 32, ptr inttoptr (i32 268435456 to ptr), align 268435456, !tbaa !18
  br label %for.body.i123

for.body.i123:                                    ; preds = %for.body.i123, %hex32.exit122
  %i.08.i124 = phi i32 [ 28, %hex32.exit122 ], [ %sub3.i132, %for.body.i123 ]
  %shr.i125 = lshr i32 %conv51, %i.08.i124
  %and.i126 = and i32 %shr.i125, 15
  %cmp1.i127 = icmp samesign ult i32 %and.i126, 10
  %add.i128 = or disjoint i32 %and.i126, 48
  %sub.i129 = add nuw nsw i32 %and.i126, 87
  %cond.i130 = select i1 %cmp1.i127, i32 %add.i128, i32 %sub.i129
  %conv.i131 = trunc nuw nsw i32 %cond.i130 to i8
  store volatile i8 %conv.i131, ptr inttoptr (i32 268435456 to ptr), align 268435456, !tbaa !18
  %sub3.i132 = add nsw i32 %i.08.i124, -4
  %cmp.not.i133 = icmp eq i32 %i.08.i124, 0
  br i1 %cmp.not.i133, label %hex32.exit134, label %for.body.i123, !llvm.loop !19

hex32.exit134:                                    ; preds = %for.body.i123
  store volatile i8 32, ptr inttoptr (i32 268435456 to ptr), align 268435456, !tbaa !18
  br label %for.body.i135

for.body.i135:                                    ; preds = %for.body.i135, %hex32.exit134
  %i.08.i136 = phi i32 [ 28, %hex32.exit134 ], [ %sub3.i144, %for.body.i135 ]
  %shr.i137 = lshr i32 %9, %i.08.i136
  %and.i138 = and i32 %shr.i137, 15
  %cmp1.i139 = icmp samesign ult i32 %and.i138, 10
  %add.i140 = or disjoint i32 %and.i138, 48
  %sub.i141 = add nuw nsw i32 %and.i138, 87
  %cond.i142 = select i1 %cmp1.i139, i32 %add.i140, i32 %sub.i141
  %conv.i143 = trunc nuw nsw i32 %cond.i142 to i8
  store volatile i8 %conv.i143, ptr inttoptr (i32 268435456 to ptr), align 268435456, !tbaa !18
  %sub3.i144 = add nsw i32 %i.08.i136, -4
  %cmp.not.i145 = icmp eq i32 %i.08.i136, 0
  br i1 %cmp.not.i145, label %hex32.exit146, label %for.body.i135, !llvm.loop !19

hex32.exit146:                                    ; preds = %for.body.i135
  store volatile i8 32, ptr inttoptr (i32 268435456 to ptr), align 268435456, !tbaa !18
  %call = tail call fastcc i32 @fib(i32 noundef 7) #4
  br label %for.body.i147

for.body.i147:                                    ; preds = %for.body.i147, %hex32.exit146
  %i.08.i148 = phi i32 [ 28, %hex32.exit146 ], [ %sub3.i156, %for.body.i147 ]
  %shr.i149 = lshr i32 %call, %i.08.i148
  %and.i150 = and i32 %shr.i149, 15
  %cmp1.i151 = icmp samesign ult i32 %and.i150, 10
  %add.i152 = or disjoint i32 %and.i150, 48
  %sub.i153 = add nuw nsw i32 %and.i150, 87
  %cond.i154 = select i1 %cmp1.i151, i32 %add.i152, i32 %sub.i153
  %conv.i155 = trunc nuw nsw i32 %cond.i154 to i8
  store volatile i8 %conv.i155, ptr inttoptr (i32 268435456 to ptr), align 268435456, !tbaa !18
  %sub3.i156 = add nsw i32 %i.08.i148, -4
  %cmp.not.i157 = icmp eq i32 %i.08.i148, 0
  br i1 %cmp.not.i157, label %hex32.exit158, label %for.body.i147, !llvm.loop !19

hex32.exit158:                                    ; preds = %for.body.i147
  store volatile i8 32, ptr inttoptr (i32 268435456 to ptr), align 268435456, !tbaa !18
  store volatile i8 10, ptr inttoptr (i32 268435456 to ptr), align 268435456, !tbaa !18
  store volatile i32 21845, ptr inttoptr (i32 286261248 to ptr), align 1048576, !tbaa !6
  br label %for.cond59

for.body37:                                       ; preds = %for.cond.cleanup21, %for.body37
  %i32.0168 = phi i32 [ 0, %for.cond.cleanup21 ], [ %inc42, %for.body37 ]
  %11 = trunc nuw nsw i32 %i32.0168 to i8
  %conv39 = or disjoint i8 %11, -16
  %arrayidx40 = getelementptr inbounds nuw i8, ptr %bytes, i32 %i32.0168
  store volatile i8 %conv39, ptr %arrayidx40, align 1, !tbaa !18
  %inc42 = add nuw nsw i32 %i32.0168, 1
  %exitcond171.not = icmp eq i32 %inc42, 8
  br i1 %exitcond171.not, label %for.cond.cleanup36, label %for.body37, !llvm.loop !20

for.cond59:                                       ; preds = %for.cond59, %hex32.exit158
  br label %for.cond59, !llvm.loop !21
}

; Function Attrs: mustprogress nocallback nofree nosync nounwind willreturn memory(argmem: readwrite)
declare void @llvm.lifetime.start.p0(ptr captures(none)) #1

; Function Attrs: nofree nosync nounwind memory(none)
define internal fastcc i32 @fib(i32 noundef range(i32 0, 8) %n) unnamed_addr #2 {
entry:
  br label %tailrecurse

tailrecurse:                                      ; preds = %cond.false, %entry
  %accumulator.tr = phi i32 [ 0, %entry ], [ %add, %cond.false ]
  %n.tr = phi i32 [ %n, %entry ], [ %sub1, %cond.false ]
  %cmp = icmp samesign ult i32 %n.tr, 2
  br i1 %cmp, label %cond.end, label %cond.false

cond.false:                                       ; preds = %tailrecurse
  %sub = add nsw i32 %n.tr, -1
  %call = tail call fastcc i32 @fib(i32 noundef %sub) #4
  %sub1 = add nsw i32 %n.tr, -2
  %add = add i32 %accumulator.tr, %call
  br label %tailrecurse

cond.end:                                         ; preds = %tailrecurse
  %accumulator.ret.tr = add i32 %accumulator.tr, %n.tr
  ret i32 %accumulator.ret.tr
}

attributes #0 = { nofree noreturn nounwind memory(readwrite, target_mem0: none, target_mem1: none) "no-builtins" "no-jump-tables"="true" "no-trapping-math"="true" "stack-protector-buffer-size"="8" "target-cpu"="generic-rv32" "target-features"="+32bit,+i,+m,+zmmul,-a,-b,-c,-d,-e,-experimental-p,-experimental-smpmpmt,-experimental-svukte,-experimental-xrivosvisni,-experimental-xrivosvizip,-experimental-xsfmclic,-experimental-xsfsclic,-experimental-zibi,-experimental-zicfilp,-experimental-zicfiss,-experimental-zvbc32e,-experimental-zvfbfa,-experimental-zvfofp8min,-experimental-zvkgs,-experimental-zvqdotq,-f,-h,-q,-relax,-sdext,-sdtrig,-sha,-shcounterenw,-shgatpa,-shlcofideleg,-shtvala,-shvsatpa,-shvstvala,-shvstvecd,-smaia,-smcdeleg,-smcntrpmf,-smcsrind,-smctr,-smdbltrp,-smepmp,-smmpm,-smnpm,-smrnmi,-smstateen,-ssaia,-ssccfg,-ssccptr,-sscofpmf,-sscounterenw,-sscsrind,-ssctr,-ssdbltrp,-ssnpm,-sspm,-ssqosid,-ssstateen,-ssstrict,-sstc,-sstvala,-sstvecd,-ssu64xl,-supm,-svade,-svadu,-svbare,-svinval,-svnapot,-svpbmt,-svvptc,-v,-xandesbfhcvt,-xandesperf,-xandesvbfhcvt,-xandesvdot,-xandesvpackfph,-xandesvsinth,-xandesvsintload,-xcvalu,-xcvbi,-xcvbitmanip,-xcvelw,-xcvmac,-xcvmem,-xcvsimd,-xmipscbop,-xmipscmov,-xmipsexectl,-xmipslsp,-xqccmp,-xqci,-xqcia,-xqciac,-xqcibi,-xqcibm,-xqcicli,-xqcicm,-xqcics,-xqcicsr,-xqciint,-xqciio,-xqcilb,-xqcili,-xqcilia,-xqcilo,-xqcilsm,-xqcisim,-xqcisls,-xqcisync,-xsfcease,-xsfmm128t,-xsfmm16t,-xsfmm32a16f,-xsfmm32a32f,-xsfmm32a8f,-xsfmm32a8i,-xsfmm32t,-xsfmm64a64f,-xsfmm64t,-xsfmmbase,-xsfvcp,-xsfvfbfexp16e,-xsfvfexp16e,-xsfvfexp32e,-xsfvfexpa,-xsfvfexpa64e,-xsfvfnrclipxfqf,-xsfvfwmaccqqq,-xsfvqmaccdod,-xsfvqmaccqoq,-xsifivecdiscarddlone,-xsifivecflushdlone,-xsmtvdot,-xtheadba,-xtheadbb,-xtheadbs,-xtheadcmo,-xtheadcondmov,-xtheadfmemidx,-xtheadmac,-xtheadmemidx,-xtheadmempair,-xtheadsync,-xtheadvdot,-xventanacondops,-xwchc,-za128rs,-za64rs,-zaamo,-zabha,-zacas,-zalasr,-zalrsc,-zama16b,-zawrs,-zba,-zbb,-zbc,-zbkb,-zbkc,-zbkx,-zbs,-zca,-zcb,-zcd,-zce,-zcf,-zclsd,-zcmop,-zcmp,-zcmt,-zdinx,-zfa,-zfbfmin,-zfh,-zfhmin,-zfinx,-zhinx,-zhinxmin,-zic64b,-zicbom,-zicbop,-zicboz,-ziccamoa,-ziccamoc,-ziccif,-zicclsm,-ziccrse,-zicntr,-zicond,-zicsr,-zifencei,-zihintntl,-zihintpause,-zihpm,-zilsd,-zimop,-zk,-zkn,-zknd,-zkne,-zknh,-zkr,-zks,-zksed,-zksh,-zkt,-ztso,-zvbb,-zvbc,-zve32f,-zve32x,-zve64d,-zve64f,-zve64x,-zvfbfmin,-zvfbfwma,-zvfh,-zvfhmin,-zvkb,-zvkg,-zvkn,-zvknc,-zvkned,-zvkng,-zvknha,-zvknhb,-zvks,-zvksc,-zvksed,-zvksg,-zvksh,-zvkt,-zvl1024b,-zvl128b,-zvl16384b,-zvl2048b,-zvl256b,-zvl32768b,-zvl32b,-zvl4096b,-zvl512b,-zvl64b,-zvl65536b,-zvl8192b" }
attributes #1 = { mustprogress nocallback nofree nosync nounwind willreturn memory(argmem: readwrite) }
attributes #2 = { nofree nosync nounwind memory(none) "no-builtins" "no-jump-tables"="true" "no-trapping-math"="true" "stack-protector-buffer-size"="8" "target-cpu"="generic-rv32" "target-features"="+32bit,+i,+m,+zmmul,-a,-b,-c,-d,-e,-experimental-p,-experimental-smpmpmt,-experimental-svukte,-experimental-xrivosvisni,-experimental-xrivosvizip,-experimental-xsfmclic,-experimental-xsfsclic,-experimental-zibi,-experimental-zicfilp,-experimental-zicfiss,-experimental-zvbc32e,-experimental-zvfbfa,-experimental-zvfofp8min,-experimental-zvkgs,-experimental-zvqdotq,-f,-h,-q,-relax,-sdext,-sdtrig,-sha,-shcounterenw,-shgatpa,-shlcofideleg,-shtvala,-shvsatpa,-shvstvala,-shvstvecd,-smaia,-smcdeleg,-smcntrpmf,-smcsrind,-smctr,-smdbltrp,-smepmp,-smmpm,-smnpm,-smrnmi,-smstateen,-ssaia,-ssccfg,-ssccptr,-sscofpmf,-sscounterenw,-sscsrind,-ssctr,-ssdbltrp,-ssnpm,-sspm,-ssqosid,-ssstateen,-ssstrict,-sstc,-sstvala,-sstvecd,-ssu64xl,-supm,-svade,-svadu,-svbare,-svinval,-svnapot,-svpbmt,-svvptc,-v,-xandesbfhcvt,-xandesperf,-xandesvbfhcvt,-xandesvdot,-xandesvpackfph,-xandesvsinth,-xandesvsintload,-xcvalu,-xcvbi,-xcvbitmanip,-xcvelw,-xcvmac,-xcvmem,-xcvsimd,-xmipscbop,-xmipscmov,-xmipsexectl,-xmipslsp,-xqccmp,-xqci,-xqcia,-xqciac,-xqcibi,-xqcibm,-xqcicli,-xqcicm,-xqcics,-xqcicsr,-xqciint,-xqciio,-xqcilb,-xqcili,-xqcilia,-xqcilo,-xqcilsm,-xqcisim,-xqcisls,-xqcisync,-xsfcease,-xsfmm128t,-xsfmm16t,-xsfmm32a16f,-xsfmm32a32f,-xsfmm32a8f,-xsfmm32a8i,-xsfmm32t,-xsfmm64a64f,-xsfmm64t,-xsfmmbase,-xsfvcp,-xsfvfbfexp16e,-xsfvfexp16e,-xsfvfexp32e,-xsfvfexpa,-xsfvfexpa64e,-xsfvfnrclipxfqf,-xsfvfwmaccqqq,-xsfvqmaccdod,-xsfvqmaccqoq,-xsifivecdiscarddlone,-xsifivecflushdlone,-xsmtvdot,-xtheadba,-xtheadbb,-xtheadbs,-xtheadcmo,-xtheadcondmov,-xtheadfmemidx,-xtheadmac,-xtheadmemidx,-xtheadmempair,-xtheadsync,-xtheadvdot,-xventanacondops,-xwchc,-za128rs,-za64rs,-zaamo,-zabha,-zacas,-zalasr,-zalrsc,-zama16b,-zawrs,-zba,-zbb,-zbc,-zbkb,-zbkc,-zbkx,-zbs,-zca,-zcb,-zcd,-zce,-zcf,-zclsd,-zcmop,-zcmp,-zcmt,-zdinx,-zfa,-zfbfmin,-zfh,-zfhmin,-zfinx,-zhinx,-zhinxmin,-zic64b,-zicbom,-zicbop,-zicboz,-ziccamoa,-ziccamoc,-ziccif,-zicclsm,-ziccrse,-zicntr,-zicond,-zicsr,-zifencei,-zihintntl,-zihintpause,-zihpm,-zilsd,-zimop,-zk,-zkn,-zknd,-zkne,-zknh,-zkr,-zks,-zksed,-zksh,-zkt,-ztso,-zvbb,-zvbc,-zve32f,-zve32x,-zve64d,-zve64f,-zve64x,-zvfbfmin,-zvfbfwma,-zvfh,-zvfhmin,-zvkb,-zvkg,-zvkn,-zvknc,-zvkned,-zvkng,-zvknha,-zvknhb,-zvks,-zvksc,-zvksed,-zvksg,-zvksh,-zvkt,-zvl1024b,-zvl128b,-zvl16384b,-zvl2048b,-zvl256b,-zvl32768b,-zvl32b,-zvl4096b,-zvl512b,-zvl64b,-zvl65536b,-zvl8192b" }
attributes #3 = { nounwind }
attributes #4 = { nobuiltin "no-builtins" }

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
!9 = !{!"Simple C/C++ TBAA"}
!10 = distinct !{!10, !11, !12}
!11 = !{!"llvm.loop.mustprogress"}
!12 = !{!"llvm.loop.unroll.disable"}
!13 = distinct !{!13, !11, !12}
!14 = distinct !{!14, !11, !12}
!15 = distinct !{!15, !11, !12}
!16 = !{!17, !17, i64 0}
!17 = !{!"short", !8, i64 0}
!18 = !{!8, !8, i64 0}
!19 = distinct !{!19, !11, !12}
!20 = distinct !{!20, !11, !12}
!21 = distinct !{!21, !12}
